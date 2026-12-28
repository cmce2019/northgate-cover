package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.CancellationClient.Cancellation.CLOSED;
import static com.northgate.acceptance.policy.EndorsementClient.Change.FIRST;
import static com.northgate.acceptance.policy.PolicyClient.JSON;
import static com.northgate.acceptance.policy.PolicyClient.body;
import static com.northgate.acceptance.policy.PolicyClient.newKey;
import static com.northgate.acceptance.policy.PolicyClient.problem;
import static java.time.Duration.ofSeconds;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertAll;

import com.northgate.acceptance.Tokens;
import com.northgate.app.NorthgateApplication;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.function.Supplier;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.function.Executable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * Create, review, issue, endorse and cancel when the database stops their transaction. One running API with its
 * delivered limits and a database of its own. The five run together: the API has no place for a sixth save.
 */
@SpringBootTest(
        classes = {NorthgateApplication.class, PausingClock.Replacement.class},
        webEnvironment = WebEnvironment.RANDOM_PORT)
class StoppedSavesAcceptanceTest {

    private static final String TODAY = "2026-12-23";
    /** Longer than every limit: without one the save succeeds, and the test says so. */
    private static final String SLOW = "perform pg_sleep(8);";
    /** The sleep ends at once, because its connection does. */
    private static final String END_CONNECTION = "perform pg_terminate_backend(pg_backend_pid()); perform pg_sleep(8);";
    /** What PostgreSQL also does, very rarely, when a wait for a lock reaches its limit. The connection stays open. */
    private static final String CANCEL = "perform pg_cancel_backend(pg_backend_pid()); perform pg_sleep(8);";

    private static final HttpClient HTTP = HttpClient.newHttpClient();
    private static final PolicyDatabase DATABASE = new PolicyDatabase();
    private static final CommitProxy PROXY = new CommitProxy(DATABASE.properties().get("spring.datasource.url"));

    @LocalServerPort
    int port;

    @Autowired
    PausingClock clock;

    private PolicyClient policies;
    private EndorsementClient endorsements;
    private CancellationClient cancellations;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        DATABASE.properties().forEach((name, value) -> registry.add(name, () -> value));
        registry.add("spring.datasource.url", PROXY::jdbcUrl);
    }

    @BeforeEach
    void start() {
        policies = new PolicyClient(port);
        endorsements = new EndorsementClient(port);
        cancellations = new CancellationClient(port);
    }

    @AfterEach
    void stopFaults() {
        clock.resume();
        PROXY.loseNothing();
    }

    /** When the trigger of the test runs. */
    enum Moment {
        WRITE("create trigger fault_%1$s before %2$s on %1$s for each row when (%3$s) execute function fault()"),
        COMMIT("create constraint trigger fault_%1$s after %2$s on %1$s deferrable initially deferred "
                + "for each row when (%3$s) execute function fault()");

        private final String trigger;

        Moment(String trigger) {
            this.trigger = trigger;
        }
    }

    enum Kind { CREATE, REVIEW, ISSUE, ENDORSE, CANCEL }

    /**
     * One request that can be sent again without a change.
     *
     * @param row the quote or policy that it locks. Empty for a new quote
     * @param nothingStored fails when the request changed something
     * @param stored checks the answer and the data after the request succeeded
     */
    private record Save(Kind kind, Optional<Row> row, Supplier<CompletableFuture<HttpResponse<String>>> request,
            Runnable nothingStored, Consumer<HttpResponse<String>> stored) {}

    private record Row(String table, String id) {}

    private record Answer(HttpResponse<String> response, Duration time) {}

    // S13_AC4

    @ParameterizedTest
    @EnumSource(Moment.class)
    void S13_AC4_every_save_with_a_slow_write_or_commit_is_stopped(Moment moment) throws Exception {
        String name = "Slow " + moment;
        List<Save> saves = Stream.of(Kind.values()).map(kind -> save(kind, name)).toList();

        List<CompletableFuture<HttpResponse<String>>> sent;
        List<CompletableFuture<Double>> locks;
        String stillSleeping;
        addFault(moment, name, SLOW);
        try {
            sent = saves.stream().map(save -> save.request().get()).toList();
            locks = locksUntilFree(saves, sent);
            CompletableFuture.allOf(sent.toArray(CompletableFuture[]::new)).join();
            // Not only the API gave up: the database stopped the transactions. A new quote has no lock that shows it.
            stillSleeping = DATABASE.query("select count(*) as total from pg_stat_activity where wait_event = 'PgSleep'")
                    .getFirst().get("total");
        } finally {
            removeFault();
        }

        assertAll(Stream.concat(
                Stream.of(() -> assertThat(stillSleeping).as("transactions that are not stopped").isEqualTo("0")),
                eachOf(saves, i -> {
                    if (saves.get(i).row().isPresent()) {
                        assertFreeInTime(locks.get(i).join());
                    }
                    assertNotStoredAndSavedLater(saves.get(i), sent.get(i).join());
                })));
    }

    @ParameterizedTest
    @EnumSource(Moment.class)
    void S13_AC4_every_save_whose_connection_ends_in_the_write_or_commit_gets_the_same_answer_at_once(Moment moment)
            throws Exception {
        assertEverySaveGetsItsAnswerAtOnce(moment, "Ended " + moment, END_CONNECTION);
    }

    private void assertEverySaveGetsItsAnswerAtOnce(Moment moment, String name, String fault) throws Exception {
        List<Save> saves = Stream.of(Kind.values()).map(kind -> save(kind, name)).toList();

        List<Answer> answers;
        addFault(moment, name, fault);
        try {
            answers = saves.stream().map(save -> timed(save.request())).toList().stream()
                    .map(CompletableFuture::join).toList();
        } finally {
            removeFault();
        }

        assertAll(eachOf(saves, i -> {
            assertThat(answers.get(i).time()).as("without the wait of 5 s").isLessThan(ofSeconds(5));
            assertNotStoredAndSavedLater(saves.get(i), answers.get(i).response());
        }));
    }

    /** Alone, because the clock cannot know which save asks. The endorsement is in {@link WaitLimitsAcceptanceTest}. */
    @ParameterizedTest
    @EnumSource(value = Kind.class, names = {"REVIEW", "ISSUE", "CANCEL"})
    void S13_AC4_other_saves_are_stopped_while_the_api_does_something_else(Kind kind) throws Exception {
        Save save = save(kind, "Busy Api");
        Row row = save.row().orElseThrow();

        clock.pauseTransactionsWhen(() -> startOfLock(row).isPresent());
        CompletableFuture<HttpResponse<String>> stopped = save.request().get();
        assertFreeInTime(secondsUntilFree(row, stopped));
        assertThat(stopped).as("the API still works on the save").isNotDone();
        clock.resume();

        assertNotStoredAndSavedLater(save, stopped.join());
    }

    @Test
    void S13_AC4_an_issue_whose_commit_answer_is_lost_is_found_with_the_same_key() {
        String quote = policies.retailQuote("Lost Issue Shop", TODAY);
        String key = newKey();

        HttpResponse<String> lost = withLostCommitAnswer(() -> policies.issueLater(quote, key));

        problem(lost, 503, "SERVICE_UNAVAILABLE");
        assertThat(DATABASE.totalsOf(quote)).as("stored, although the answer was lost").isEqualTo("1 1 1 1");
        String id = DATABASE.query("select id from policy where quote_id = ?::uuid", quote).getFirst().get("id");
        HttpResponse<String> repeated = policies.issue(quote, key);
        JsonNode policy = PolicyClient.issued(repeated);
        assertThat(repeated.headers().allValues("Idempotency-Replayed")).containsExactly("true");
        assertThat(policy.path("id").asString()).isEqualTo(id);
        assertThat(policy).isEqualTo(policies.openPolicy(id));
        assertThat(DATABASE.totalsOf(quote)).isEqualTo("1 1 1 1");
    }

    @Test
    void S13_AC4_a_review_whose_commit_answer_is_lost_is_stored_once() {
        String quote = quoteToReview("Lost Review Bar");
        JsonNode before = policies.openQuote(quote);

        HttpResponse<String> lost = withLostCommitAnswer(() -> review(quote, "APPROVED", "First comment"));

        problem(lost, 503, "SERVICE_UNAVAILABLE");
        JsonNode stored = policies.openQuote(quote);
        assertThat(stored).isEqualTo(approved(before, "First comment"));
        problem(review(quote, "APPROVED", "First comment").join(), 409, "QUOTE_ALREADY_REVIEWED");
        assertThat(policies.openQuote(quote)).isEqualTo(stored);
    }

    // S49_AC1

    @Test
    void S49_AC1_every_save_whose_write_is_cancelled_is_unavailable_and_works_later() throws Exception {
        assertEverySaveIsCancelled(Moment.WRITE);
    }

    @Test
    void S49_AC1_every_save_whose_commit_is_cancelled_is_unavailable_and_works_later() throws Exception {
        assertEverySaveIsCancelled(Moment.COMMIT);
    }

    private void assertEverySaveIsCancelled(Moment moment) throws Exception {
        long before = DATABASE.cancelledStatements();

        assertEverySaveGetsItsAnswerAtOnce(moment, "Cancelled " + moment, CANCEL);

        assertCancelled(before + Kind.values().length);
    }

    @ParameterizedTest
    @EnumSource(value = Kind.class, names = {"ISSUE", "ENDORSE"})
    void S49_AC1_a_save_that_is_cancelled_while_it_waits_for_a_lock_is_unavailable_and_works_later(Kind kind)
            throws Exception {
        Save save = save(kind, "Cancelled Wait");
        long before = DATABASE.cancelledStatements();

        HttpResponse<String> cancelled;
        try (RowLock lock = lock(save.row().orElseThrow())) {
            CompletableFuture<HttpResponse<String>> sent = save.request().get();
            lock.cancelTheStatementThatWaits();
            cancelled = sent.join();
        }

        assertNotStoredAndSavedLater(save, cancelled);
        assertCancelled(before + 1);
    }

    /** Without this, another failure with the same answer would also pass. The log can arrive a moment later. */
    private static void assertCancelled(long statements) {
        waitUntil("PostgreSQL logs the cancelled statements", () -> DATABASE.cancelledStatements() >= statements);
        assertThat(DATABASE.cancelledStatements()).as("cancelled statements").isEqualTo(statements);
    }

    // The five saves. The name decides which of them the trigger of a test finds.

    private Save save(Kind kind, String name) {
        return switch (kind) {
            case CREATE -> creation(name + " Create");
            case REVIEW -> review(name + " Review");
            case ISSUE -> issue(name + " Issue");
            case ENDORSE -> endorsement(name);
            case CANCEL -> cancellation(name);
        };
    }

    private Save creation(String name) {
        Supplier<String> stored = () -> DATABASE.query("""
                select concat_ws(' ', count(distinct q.id), count(r.id)) as total
                from quote q left join quote_review_reason r on r.quote_id = q.id where q.business_name = ?
                """, name).getFirst().get("total");
        return new Save(Kind.CREATE, Optional.empty(), () -> createToReview(name),
                () -> assertThat(stored.get()).as("quotes and reasons").isEqualTo("0 0"),
                response -> {
                    assertThat(response.statusCode()).as(response.body()).isEqualTo(201);
                    JsonNode quote = body(response);
                    assertThat(quote.path("annualPremium").asString()).isEqualTo("2244.00");
                    assertThat(policies.openQuote(id(quote))).isEqualTo(quote);
                    assertThat(stored.get()).as("quotes and reasons").isEqualTo("1 1");
                });
    }

    private Save review(String name) {
        String quote = quoteToReview(name);
        JsonNode before = policies.openQuote(quote);
        return new Save(Kind.REVIEW, Optional.of(new Row("quote", quote)), () -> review(quote, "APPROVED", "Seen on site"),
                () -> assertThat(policies.openQuote(quote)).isEqualTo(before),
                response -> {
                    assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
                    assertThat(body(response)).isEqualTo(approved(before, "Seen on site"));
                    assertThat(policies.openQuote(quote)).isEqualTo(body(response));
                });
    }

    private Save issue(String name) {
        String quote = policies.retailQuote(name, TODAY);
        JsonNode before = policies.openQuote(quote);
        String key = newKey();
        return new Save(Kind.ISSUE, Optional.of(new Row("quote", quote)), () -> policies.issueLater(quote, key),
                () -> {
                    assertThat(policies.openQuote(quote)).isEqualTo(before);
                    assertThat(DATABASE.totalsOf(quote)).isEqualTo("0 0 0 0");
                },
                response -> {
                    JsonNode policy = PolicyClient.issued(response);
                    assertNotReplayed(response);
                    assertThat(policies.openPolicy(id(policy))).isEqualTo(policy);
                    assertThat(policies.openQuote(quote).path("status").asString()).isEqualTo("ISSUED");
                    assertThat(DATABASE.totalsOf(quote)).isEqualTo("1 1 1 1");
                });
    }

    private Save endorsement(String reason) {
        JsonNode policy = policies.issued(policies.retailQuote("Endorsed Shop", TODAY));
        String key = newKey();
        return change(Kind.ENDORSE, policy,
                () -> endorsements.endorseLater(id(policy), key, 0, FIRST.because(reason)), "376.96", "1 2 2 2");
    }

    /** 100 days of 365 left of 630.00. */
    private Save cancellation(String reason) {
        JsonNode policy = policies.issued(policies.retailQuote("Cancelled Shop", TODAY));
        String key = newKey();
        return change(Kind.CANCEL, policy,
                () -> cancellations.cancelLater(id(policy), key, 0, CLOSED.because(reason)), "-172.60", "1 1 2 2");
    }

    private Save change(Kind kind, JsonNode policy, Supplier<CompletableFuture<HttpResponse<String>>> request,
            String amount, String totals) {
        String quote = policy.path("quoteId").asString();
        return new Save(kind, Optional.of(new Row("policy", id(policy))), request,
                () -> {
                    assertThat(policies.openPolicy(id(policy))).isEqualTo(policy);
                    assertThat(DATABASE.totalsOf(quote)).isEqualTo("1 1 1 1");
                },
                response -> {
                    assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
                    assertNotReplayed(response);
                    assertThat(body(response).path("movements").path(1).path("amount").asString()).isEqualTo(amount);
                    assertThat(policies.openPolicy(id(policy))).isEqualTo(body(response));
                    assertThat(DATABASE.totalsOf(quote)).isEqualTo(totals);
                });
    }

    // Faults

    /** In a table that each of the five saves writes. */
    private static void addFault(Moment moment, String name, String action) throws SQLException {
        DATABASE.execute("create function fault() returns trigger language plpgsql as $$ begin %s return new; end; $$"
                .formatted(action));
        // One trigger for each table: its name has the one of the table.
        DATABASE.execute(moment.trigger.formatted(
                "quote", "insert or update", "new.business_name in ('%1$s Create', '%1$s Review')".formatted(name)));
        DATABASE.execute(moment.trigger.formatted("policy", "insert", "new.business_name = '%s Issue'".formatted(name)));
        DATABASE.execute(moment.trigger.formatted("premium_movement", "insert", "new.reason = '%s'".formatted(name)));
    }

    private static void removeFault() throws SQLException {
        DATABASE.execute("drop function if exists fault() cascade");
    }

    private static HttpResponse<String> withLostCommitAnswer(Supplier<CompletableFuture<HttpResponse<String>>> request) {
        PROXY.loseNextCommitAnswer();
        HttpResponse<String> response = request.get().join();
        assertThat(PROXY.stillWaitsForCommit()).as("the proxy still waits for a commit").isFalse();
        return response;
    }

    // Locks

    /** One for each save, measured at the same time. Zero for a save without a lock. */
    private static List<CompletableFuture<Double>> locksUntilFree(
            List<Save> saves, List<CompletableFuture<HttpResponse<String>>> sent) {
        return Stream.iterate(0, i -> i < saves.size(), i -> i + 1)
                .map(i -> CompletableFuture.supplyAsync(
                        () -> saves.get(i).row().map(row -> secondsUntilFree(row, sent.get(i))).orElse(0.0),
                        Thread::startVirtualThread))
                .toList();
    }

    /** With the clock of the database, from the start of the transaction, which is just before the lock. */
    private static double secondsUntilFree(Row row, CompletableFuture<?> save) {
        waitUntil("the save has the lock", () -> startOfLock(row).isPresent() || save.isDone());
        String start = startOfLock(row).orElseThrow(() -> new AssertionError("The save ended without its limit"));
        try (RowLock _ = lock(row)) {
            return Double.parseDouble(DATABASE.query(
                    "select extract(epoch from clock_timestamp() - ?::timestamptz)::text as seconds", start)
                    .getFirst().get("seconds"));
        } catch (SQLException e) {
            throw new AssertionError("The lock was not free in 15 s", e);
        }
    }

    private static RowLock lock(Row row) throws SQLException {
        return row.table().equals("quote") ? RowLock.ofQuote(DATABASE, row.id()) : RowLock.ofPolicy(DATABASE, row.id());
    }

    private static void assertFreeInTime(double seconds) {
        assertThat(seconds).as("seconds until the lock is free").isBetween(5.0, 6.0);
    }

    /** When the transaction that has the lock of the row started. It takes no lock itself. */
    private static Optional<String> startOfLock(Row row) {
        return DATABASE.query("""
                select a.xact_start::text as start from %s r join pg_stat_activity a on a.backend_xid = r.xmax
                where r.id = ?::uuid
                """.formatted(row.table()), row.id()).stream().map(found -> found.get("start")).findAny();
    }

    private static void waitUntil(String state, BooleanSupplier reached) {
        long limit = System.nanoTime() + ofSeconds(10).toNanos();
        while (!reached.getAsBoolean()) {
            assertThat(System.nanoTime()).as("%s in 10 s", state).isLessThan(limit);
            try {
                Thread.sleep(20);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new AssertionError("Interrupted", e);
            }
        }
    }

    // Helpers

    private static void assertNotStoredAndSavedLater(Save save, HttpResponse<String> stopped) {
        problem(stopped, 503, "SERVICE_UNAVAILABLE");
        save.nothingStored().run();
        save.stored().accept(save.request().get().join());
    }

    @FunctionalInterface
    private interface Check {
        void of(int index) throws Exception;
    }

    /** Every save is checked, also after another one failed. The message names it. */
    private static Stream<Executable> eachOf(List<Save> saves, Check check) {
        return Stream.iterate(0, i -> i < saves.size(), i -> i + 1)
                .map(i -> () -> assertAll(saves.get(i).kind().name(), () -> check.of(i)));
    }

    private static CompletableFuture<Answer> timed(Supplier<CompletableFuture<HttpResponse<String>>> request) {
        long start = System.nanoTime();
        return request.get().thenApply(response -> new Answer(response, Duration.ofNanos(System.nanoTime() - start)));
    }

    private static void assertNotReplayed(HttpResponse<String> response) {
        assertThat(response.headers().allValues("Idempotency-Replayed")).isEmpty();
    }

    private static JsonNode approved(JsonNode before, String comment) {
        assertThat(before.path("canReview").asBoolean(false)).as("another agent created it").isTrue();
        assertThat(before.path("issueBy").asString("")).isEqualTo("2027-01-22");
        ObjectNode expected = before.deepCopy().asObject();
        expected.put("status", "READY");
        expected.put("canReview", false);
        // The clock of the test does not move. PostgreSQL keeps its microseconds.
        expected.set("review", JSON.readTree("""
                {"decision": "APPROVED", "comment": "%s", "reviewedBy": {"id": "agent-a", "name": "Agent A"},
                 "reviewedAt": "2026-12-23T09:15:30.123456Z"}
                """.formatted(comment)));
        return expected;
    }

    private CompletableFuture<HttpResponse<String>> createToReview(String name) {
        return post("/api/v1/quotes", Map.of("businessName", name, "businessType", "RESTAURANT",
                "insuredValue", "600000.00", "startDate", "2027-02-01"));
    }

    /** Nobody can review a quote of their own (R07_AC4), and these tests have one agent. */
    private String quoteToReview(String name) {
        HttpResponse<String> response = createToReview(name).join();
        assertThat(response.statusCode()).as(response.body()).isEqualTo(201);
        String quote = id(body(response));
        try {
            DATABASE.execute("update quote set created_by_id = 'another-agent' where id = ?::uuid", quote);
        } catch (SQLException e) {
            throw new AssertionError("The creator of the quote did not change", e);
        }
        return quote;
    }

    private CompletableFuture<HttpResponse<String>> review(String quote, String decision, String comment) {
        return post("/api/v1/quotes/" + quote + "/review", Map.of("decision", decision, "comment", comment));
    }

    private CompletableFuture<HttpResponse<String>> post(String path, Map<String, String> body) {
        HttpRequest request = Tokens.asAgentA(HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)))
                .timeout(ofSeconds(20))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(body)))
                .build();
        return HTTP.sendAsync(request, HttpResponse.BodyHandlers.ofString());
    }

    private static String id(JsonNode resource) {
        return resource.path("id").asString();
    }
}
