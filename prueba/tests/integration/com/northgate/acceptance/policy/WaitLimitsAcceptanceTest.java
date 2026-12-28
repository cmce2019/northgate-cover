package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.PolicyClient.JSON;
import static com.northgate.acceptance.policy.PolicyClient.body;
import static com.northgate.acceptance.policy.PolicyClient.issued;
import static com.northgate.acceptance.policy.PolicyClient.newKey;
import static com.northgate.acceptance.policy.PolicyClient.problem;
import static java.time.Duration.ofSeconds;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Tokens;
import com.northgate.app.NorthgateApplication;
import com.zaxxer.hikari.HikariDataSource;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.Connection;
import java.sql.SQLException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.function.BooleanSupplier;
import java.util.function.Supplier;
import java.util.stream.Stream;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;

/** One running API with its delivered limits and a database of its own. The locks belong to connections of the test. */
@SpringBootTest(
        classes = {NorthgateApplication.class, PausingClock.Replacement.class},
        webEnvironment = WebEnvironment.RANDOM_PORT)
class WaitLimitsAcceptanceTest {

    private static final String TODAY = "2026-12-23";
    private static final int AGENTS = 10;
    private static final PolicyDatabase DATABASE = new PolicyDatabase();
    private static final HttpClient HTTP = HttpClient.newHttpClient();

    @LocalServerPort
    int port;

    @Autowired
    PausingClock clock;

    @Autowired
    DataSource connections;

    private PolicyClient api;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        DATABASE.properties().forEach((name, value) -> registry.add(name, () -> value));
    }

    @BeforeEach
    void start() {
        api = new PolicyClient(port);
    }

    @AfterEach
    void resumeClock() {
        clock.resume();
    }

    private record Answer(HttpResponse<String> response, Duration time) {}

    // S13_AC1

    @Test
    void S13_AC1_ten_simultaneous_issues_of_one_quote_create_one_policy() throws Exception {
        String quote = api.retailQuote("Ten Issues Shop", TODAY);

        List<HttpResponse<String>> answers = tenTogether(
                () -> RowLock.ofQuote(DATABASE, quote), () -> api.issueLater(quote, newKey()));

        issued(theOnlyOneWith(201, answers));
        assertThat(others(201, answers)).hasSize(AGENTS - 1)
                .allSatisfy(answer -> problem(answer, 409, "QUOTE_ALREADY_ISSUED"));
        assertThat(DATABASE.totalsOf(quote)).isEqualTo("1 1 1 1");
    }

    @Test
    void S13_AC1_ten_simultaneous_endorsements_of_one_version_change_the_policy_once() throws Exception {
        JsonNode policy = policy("Ten Endorsements Shop");
        String id = id(policy);

        List<HttpResponse<String>> answers = tenTogether(
                () -> RowLock.ofPolicy(DATABASE, id), () -> endorseLater(id, newKey(), "New stock"));

        assertEndorsed(id, theOnlyOneWith(200, answers));
        assertThat(others(200, answers)).hasSize(AGENTS - 1)
                .allSatisfy(answer -> problem(answer, 412, "POLICY_CHANGED"));
        assertThat(totalsOf(policy)).isEqualTo("1 2 2 2");
    }

    // S13_AC2

    @Test
    void S13_AC2_an_endorsement_waits_three_seconds_for_the_lock_of_its_policy() throws Exception {
        JsonNode policy = policy("Locked Policy Shop");
        String id = id(policy);
        String key = newKey();

        Answer rejected;
        try (RowLock _ = RowLock.ofPolicy(DATABASE, id)) {
            rejected = timed(() -> endorseLater(id, key, "New stock")).join();
            assertThat(totalsOf(policy)).isEqualTo("1 1 1 1");
        }

        problem(rejected.response(), 409, "CONCURRENT_CHANGE");
        assertThat(rejected.time()).isBetween(ofSeconds(3), ofSeconds(5));
        assertThat(api.openPolicy(id)).isEqualTo(policy);
        assertEndorsed(id, endorseLater(id, key, "New stock").join());
        assertThat(totalsOf(policy)).isEqualTo("1 2 2 2");
    }

    @Test
    void S13_AC2_an_issue_waits_three_seconds_for_the_lock_of_its_quote() throws Exception {
        String quote = api.retailQuote("Locked Quote Shop", TODAY);
        JsonNode before = api.openQuote(quote);
        String key = newKey();

        Answer rejected;
        try (RowLock _ = RowLock.ofQuote(DATABASE, quote)) {
            rejected = timed(() -> api.issueLater(quote, key)).join();
            assertThat(DATABASE.totalsOf(quote)).isEqualTo("0 0 0 0");
        }

        problem(rejected.response(), 409, "CONCURRENT_CHANGE");
        assertThat(rejected.time()).isBetween(ofSeconds(3), ofSeconds(5));
        assertThat(api.openQuote(quote)).isEqualTo(before);
        HttpResponse<String> repeated = api.issue(quote, key);
        issued(repeated);
        assertNotReplayed(repeated);
        assertThat(DATABASE.totalsOf(quote)).isEqualTo("1 1 1 1");
    }

    // S13_AC3

    @Test
    void S13_AC3_ten_saves_of_a_locked_policy_get_an_answer_and_do_not_stop_the_reads() throws Exception {
        JsonNode policy = policy("Stuck Shop");
        JsonNode other = policy("Quiet Shop");
        String id = id(policy);

        List<Answer> saves;
        List<Answer> reads = new ArrayList<>();
        try (RowLock _ = RowLock.ofPolicy(DATABASE, id)) {
            List<CompletableFuture<Answer>> sent = Stream.generate(() -> timed(() -> endorseLater(id, newKey(), "New stock")))
                    .limit(AGENTS).toList();
            waitUntil("a save waits for the lock", () -> waitingForALock() > 0 || sent.stream().allMatch(CompletableFuture::isDone));
            CompletableFuture<Void> all = CompletableFuture.allOf(sent.toArray(CompletableFuture[]::new));
            while (!all.isDone()) {
                reads.add(timed(() -> getLater(id)).join());
                reads.add(timed(() -> getLater(id(other))).join());
                Thread.sleep(50);
            }
            saves = sent.stream().map(CompletableFuture::join).toList();
        }

        assertThat(saves).allSatisfy(save -> {
            if (save.response().statusCode() == 409) {
                problem(save.response(), 409, "CONCURRENT_CHANGE");
            } else {
                problem(save.response(), 503, "SERVICE_UNAVAILABLE");
            }
            assertThat(save.time()).isLessThan(ofSeconds(6));
        });
        assertThat(reads).as("reads while the saves wait").isNotEmpty().allSatisfy(read -> {
            assertThat(read.response().statusCode()).as(read.response().body()).isEqualTo(200);
            assertThat(read.time()).isLessThan(ofSeconds(1));
        });
        assertThat(totalsOf(policy)).isEqualTo("1 1 1 1");
    }

    // S13_AC4

    @Test
    void S13_AC4_a_save_with_a_slow_query_is_stopped() throws Exception {
        JsonNode policy = policy("Slow Query Shop");
        String id = id(policy);
        String key = newKey();
        // 8 s: without a limit the save succeeds, and the test says so.
        DATABASE.execute("""
                create function wait_in_query() returns trigger language plpgsql as $$
                begin perform pg_sleep(8); return new; end; $$
                """);
        DATABASE.execute("""
                create trigger slow_movement before insert on premium_movement
                for each row when (new.reason = 'Slow stock') execute function wait_in_query()
                """);

        CompletableFuture<HttpResponse<String>> stopped;
        try {
            stopped = endorseLater(id, key, "Slow stock");
            assertLockIsFreeAfterItsLimit(id, stopped);
            stopped.join();
        } finally {
            DATABASE.execute("drop function wait_in_query() cascade");
        }

        assertStoppedAndSavedLater(policy, key, "Slow stock", stopped.join());
    }

    @Test
    void S13_AC4_a_save_is_stopped_while_the_api_does_something_else() throws Exception {
        JsonNode policy = policy("Busy Api Shop");
        String id = id(policy);
        String key = newKey();

        clock.pauseTransactions();
        CompletableFuture<HttpResponse<String>> stopped = endorseLater(id, key, "New stock");
        assertLockIsFreeAfterItsLimit(id, stopped);
        assertThat(stopped).as("the API still works on the save").isNotDone();
        clock.resume();

        assertStoppedAndSavedLater(policy, key, "New stock", stopped.join());
    }

    /** With the clock of the database, from the start of the transaction, which is just before the lock. */
    private void assertLockIsFreeAfterItsLimit(String id, CompletableFuture<?> save) throws Exception {
        waitUntil("the save has the lock", () -> isLocked(id) || save.isDone());
        String start = DATABASE.query("""
                select min(xact_start)::text as start from pg_stat_activity
                where datname = current_database() and backend_type = 'client backend' and pid <> pg_backend_pid()
                """).getFirst().get("start");
        assertThat(start).as("the transaction of the save").isNotNull();

        try (RowLock _ = RowLock.ofPolicy(DATABASE, id)) {
            String seconds = DATABASE.query(
                    "select extract(epoch from clock_timestamp() - ?::timestamptz)::text as seconds", start)
                    .getFirst().get("seconds");
            assertThat(Double.parseDouble(seconds)).as("seconds until the lock is free").isBetween(5.0, 6.0);
        }
    }

    private void assertStoppedAndSavedLater(JsonNode policy, String key, String reason, HttpResponse<String> stopped) {
        problem(stopped, 503, "SERVICE_UNAVAILABLE");
        assertThat(totalsOf(policy)).isEqualTo("1 1 1 1");
        assertThat(api.openPolicy(id(policy))).isEqualTo(policy);
        assertEndorsed(id(policy), endorseLater(id(policy), key, reason).join());
        assertThat(totalsOf(policy)).isEqualTo("1 2 2 2");
    }

    // S13_AC5

    @Test
    void S13_AC5_a_request_without_a_connection_gets_an_answer() throws Exception {
        String id = id(policy("No Connection Shop"));
        Supplier<CompletableFuture<HttpResponse<String>>> create = () -> send(request("/api/v1/quotes")
                .header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString("""
                        {"businessName": "Waiting Shop", "businessType": "OFFICE", "insuredValue": "300000.00",
                         "startDate": "2026-12-23"}
                        """)));

        List<Answer> answers;
        List<Connection> taken = new ArrayList<>();
        try {
            // All of them, taken by the test: a lock would let them go after 3 s.
            for (int i = 0; i < connections.unwrap(HikariDataSource.class).getMaximumPoolSize(); i++) {
                taken.add(connections.getConnection());
            }
            CompletableFuture<Answer> read = timed(() -> getLater(id));
            CompletableFuture<Answer> save = timed(create);
            answers = List.of(read.join(), save.join());
        } finally {
            for (Connection connection : taken) {
                connection.close();
            }
        }

        assertThat(answers).allSatisfy(answer -> {
            problem(answer.response(), 503, "SERVICE_UNAVAILABLE");
            assertThat(answer.time()).isBetween(ofSeconds(2), ofSeconds(4));
        });
        assertThat(getLater(id).join().statusCode()).isEqualTo(200);
        assertThat(create.get().join().statusCode()).isEqualTo(201);
    }

    // S49_AC2

    @Test
    void S49_AC2_a_read_whose_statement_is_cancelled_is_unavailable_and_the_next_one_works() throws Exception {
        JsonNode policy = policy("Cancelled Read Shop");
        String id = id(policy);

        HttpResponse<String> cancelled;
        try (RowLock lock = RowLock.ofEveryPolicy(DATABASE)) {
            CompletableFuture<HttpResponse<String>> sent = getLater(id);
            lock.cancelTheStatementThatWaits();
            cancelled = sent.join();
        }

        problem(cancelled, 503, "SERVICE_UNAVAILABLE");
        assertThat(api.openPolicy(id)).isEqualTo(policy);
    }

    // Helpers

    @FunctionalInterface
    private interface Locking {
        RowLock lock() throws SQLException;
    }

    /**
     * Sends ten requests and lets the row go when at least two wait for it, so the transactions really overlap. The API
     * runs fewer than ten saves at once, and the others wait only 2 s: waiting here for more would change the answers.
     */
    private List<HttpResponse<String>> tenTogether(
            Locking row, Supplier<CompletableFuture<HttpResponse<String>>> request) throws Exception {
        List<CompletableFuture<HttpResponse<String>>> answers;
        try (RowLock _ = row.lock()) {
            answers = Stream.generate(request).limit(AGENTS).toList();
            waitUntil("two requests wait for the row", () -> waitingForALock() >= 2);
        }
        return answers.stream().map(CompletableFuture::join).toList();
    }

    private static void waitUntil(String state, BooleanSupplier reached) throws InterruptedException {
        long limit = System.nanoTime() + ofSeconds(10).toNanos();
        while (!reached.getAsBoolean()) {
            assertThat(System.nanoTime()).as("%s in 10 s", state).isLessThan(limit);
            Thread.sleep(20);
        }
    }

    private static int waitingForALock() {
        return Integer.parseInt(DATABASE.query("""
                select count(*) as total from pg_stat_activity
                where wait_event_type = 'Lock' and datname = current_database()
                """).getFirst().get("total"));
    }

    private static boolean isLocked(String policyId) {
        return DATABASE.query("select id from policy where id = ?::uuid for update skip locked", policyId).isEmpty();
    }

    private static CompletableFuture<Answer> timed(Supplier<CompletableFuture<HttpResponse<String>>> request) {
        long start = System.nanoTime();
        return request.get().thenApply(response -> new Answer(response, Duration.ofNanos(System.nanoTime() - start)));
    }

    /** Retail, 300,000.00, premium 630.00. */
    private JsonNode policy(String name) {
        return api.issued(api.retailQuote(name, TODAY));
    }

    /** Changes revision 0 to 600,000.00 from 24 June 2027, as in S03. */
    private CompletableFuture<HttpResponse<String>> endorseLater(String policyId, String key, String reason) {
        return send(request("/api/v1/policies/" + policyId + "/endorsements")
                .header("Content-Type", "application/json")
                .header("Idempotency-Key", key)
                .header("If-Match", "\"0\"")
                .POST(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(Map.of(
                        "insuredValue", "600000.00", "effectiveDate", "2027-06-24", "reason", reason)))));
    }

    private CompletableFuture<HttpResponse<String>> getLater(String policyId) {
        return send(request("/api/v1/policies/" + policyId).GET());
    }

    private HttpRequest.Builder request(String path) {
        return Tokens.asAgentA(HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))).timeout(ofSeconds(20));
    }

    private static CompletableFuture<HttpResponse<String>> send(HttpRequest.Builder request) {
        return HTTP.sendAsync(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    private void assertEndorsed(String policyId, HttpResponse<String> response) {
        assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
        assertNotReplayed(response);
        assertThat(response.headers().allValues("ETag")).containsExactly("\"1\"");
        JsonNode policy = body(response);
        assertThat(policy.path("versions").size()).isEqualTo(2);
        assertThat(policy.path("versions").path(1).path("annualPremium").asString()).isEqualTo("1386.00");
        assertThat(policy.path("movements").size()).isEqualTo(2);
        assertThat(policy.path("movements").path(1).path("amount").asString()).isEqualTo("376.96");
        assertThat(api.openPolicy(policyId)).isEqualTo(policy);
    }

    private static void assertNotReplayed(HttpResponse<String> response) {
        assertThat(response.headers().allValues("Idempotency-Replayed")).isEmpty();
    }

    private static HttpResponse<String> theOnlyOneWith(int status, List<HttpResponse<String>> answers) {
        List<HttpResponse<String>> found = answers.stream().filter(answer -> answer.statusCode() == status).toList();
        assertThat(found).as("answers with %s in %s", status, answers.stream().map(HttpResponse::body).toList()).hasSize(1);
        return found.getFirst();
    }

    private static List<HttpResponse<String>> others(int status, List<HttpResponse<String>> answers) {
        return answers.stream().filter(answer -> answer.statusCode() != status).toList();
    }

    /** The policies, versions, movements and keys of the policy, for example {@code 1 1 1 1}. */
    private static String totalsOf(JsonNode policy) {
        return DATABASE.totalsOf(policy.path("quoteId").asString());
    }

    private static String id(JsonNode policy) {
        return policy.path("id").asString();
    }
}
