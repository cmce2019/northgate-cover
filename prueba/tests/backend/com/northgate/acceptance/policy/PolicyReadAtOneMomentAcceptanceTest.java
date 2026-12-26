package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.CancellationClient.Cancellation.CLOSED;
import static com.northgate.acceptance.policy.EndorsementClient.Change.FIRST;
import static com.northgate.acceptance.policy.EndorsementClient.endorsed;
import static com.northgate.acceptance.policy.PolicyClient.body;
import static com.northgate.acceptance.policy.PolicyClient.issued;
import static com.northgate.acceptance.policy.PolicyClient.newKey;
import static com.northgate.acceptance.policy.PolicyClient.problem;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.app.NorthgateApplication;
import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.BooleanSupplier;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;

/**
 * A policy is read as it was at one moment (E25). A request that reads is stopped before each of its SQL statements,
 * one at a time, while another one saves a change. How many statements there are does not matter.
 *
 * <p>The limits of the API are longer than the delivered ones: PostgreSQL ends a transaction after 5 s, and on a slow
 * machine a request can be stopped for longer. PostgreSQL uses no index here: one would give the rows in order also to a
 * query that does not ask for an order.
 */
@SpringBootTest(
        classes = {NorthgateApplication.class, PolicyClock.Replacement.class, StatementStop.Installed.class},
        properties = {"northgate.limits.connection-seconds=60", "northgate.limits.lock-seconds=60",
            "northgate.limits.transaction-seconds=60", "northgate.limits.database-answer-seconds=90",
            "northgate.limits.save-seconds=60",
            "spring.datasource.hikari.connection-init-sql=set enable_indexscan = off; set enable_bitmapscan = off"},
        webEnvironment = WebEnvironment.RANDOM_PORT)
class PolicyReadAtOneMomentAcceptanceTest {

    private static final String TODAY = "2026-12-23";
    private static final Pattern TABLE_OF_A_POLICY = Pattern.compile("\\b(policy|policy_version|premium_movement)\\b");
    private static final PolicyDatabase DATABASE = new PolicyDatabase();

    @LocalServerPort
    int port;

    @Autowired
    PolicyClock clock;

    @Autowired
    StatementStop statements;

    private PolicyClient policies;
    private EndorsementClient endorsements;
    private CancellationClient cancellations;
    private PreviewClient previews;

    /** What is saved while a request is stopped, and policy P after it. */
    private enum Saved {
        NOTHING("\"0\"", "ACTIVE",
                List.of("1 300000.00 IN_FORCE"),
                List.of("ISSUE 2026-12-23 630.00")),
        /** R03_AC1. */
        ENDORSEMENT("\"1\"", "ACTIVE",
                List.of("1 300000.00 IN_FORCE", "2 600000.00 SCHEDULED"),
                List.of("ISSUE 2026-12-23 630.00", "ENDORSEMENT 2027-06-24 376.96")),
        /** R04_AC1. */
        CANCELLATION("\"1\"", "CANCELLED",
                List.of("1 300000.00 IN_FORCE"),
                List.of("ISSUE 2026-12-23 630.00", "CANCELLATION 2027-09-14 -172.60")),
        /** R03_AC1, and then a cancellation from an earlier date. It also changes the stored version 2. */
        REVERSED_ENDORSEMENT("\"2\"", "CANCELLED",
                List.of("1 300000.00 IN_FORCE", "2 600000.00 REVERSED"),
                List.of("ISSUE 2026-12-23 630.00", "ENDORSEMENT 2027-06-24 376.96", "ENDORSEMENT 2027-06-24 -376.96",
                        "CANCELLATION 2027-06-06 -345.21"));

        final String etag;
        final String status;
        final List<String> versions;
        final List<String> movements;

        Saved(String etag, String status, List<String> versions, List<String> movements) {
            this.etag = etag;
            this.status = status;
            this.versions = versions;
            this.movements = movements;
        }
    }

    /** The requests that read a policy without its lock. */
    private enum Read {
        OPEN,
        PREVIEW_ENDORSEMENT,
        /** Of the same endorsement that is saved meanwhile. */
        PREVIEW_SAME_ENDORSEMENT,
        PREVIEW_CANCELLATION,
        ISSUE_AGAIN,
        /** The second of two issues with one key, sent at once. */
        SECOND_ISSUE;

        boolean isPreview() {
            return name().startsWith("PREVIEW_");
        }
    }

    /** One policy P, and the request that reads it. */
    private record Reading(
            String quoteId, String policyId, List<String> keys, CompletableFuture<HttpResponse<String>> answer) {}

    /** A reading that was stopped while a change was saved. {@code before} is the same answer without a change. */
    private record Stopped(Reading reading, String place, HttpResponse<String> before, HttpResponse<String> answer) {}

    private record Whole(String etag, JsonNode body) {

        static Whole of(HttpResponse<String> response) {
            return new Whole(etagOf(response), PolicyClient.body(response));
        }
    }

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        DATABASE.properties().forEach((name, value) -> registry.add(name, () -> value));
    }

    @BeforeEach
    void start() {
        clock.set(PolicyClock.START);
        policies = new PolicyClient(port);
        endorsements = new EndorsementClient(port);
        cancellations = new CancellationClient(port);
        previews = new PreviewClient(port);
    }

    @AfterEach
    void letGo() {
        statements.letGo();
    }

    // E25_AC1

    @ParameterizedTest
    @EnumSource(value = Saved.class, mode = EnumSource.Mode.EXCLUDE, names = "NOTHING")
    void E25_AC1_an_opened_policy_is_the_one_before_or_the_one_after_a_change(Saved saved) throws Exception {
        assertEachIsWhole(Read.OPEN, 200, saved);
    }

    // E25_AC2

    @ParameterizedTest
    @CsvSource({
        "PREVIEW_ENDORSEMENT,  ENDORSEMENT,          492.15",
        "PREVIEW_ENDORSEMENT,  CANCELLATION,         492.15",
        "PREVIEW_ENDORSEMENT,  REVERSED_ENDORSEMENT, 492.15",
        "PREVIEW_SAME_ENDORSEMENT, ENDORSEMENT,      376.96",
        "PREVIEW_CANCELLATION, ENDORSEMENT,          -172.60",
        "PREVIEW_CANCELLATION, CANCELLATION,         -172.60",
        "PREVIEW_CANCELLATION, REVERSED_ENDORSEMENT, -172.60"
    })
    void E25_AC2_a_preview_has_the_amount_from_before_a_change_or_says_that_the_policy_changed(
            Read preview, Saved saved, String amount) throws Exception {
        List<String> wrong = new ArrayList<>();
        for (Stopped stopped : stoppedAtEachStatement(preview, saved)) {
            assertThat(amountOf(stopped.before())).isEqualTo(amount);
            HttpResponse<String> answer = stopped.answer();
            boolean fromBefore = answer.statusCode() == 200 && body(answer).equals(body(stopped.before()));
            boolean changed = answer.statusCode() == 412
                    && body(answer).path("code").asString().equals("POLICY_CHANGED");
            if (!fromBefore && !changed) {
                wrong.add(stopped.place() + ": " + answer.statusCode() + " " + amountOf(answer)
                        + body(answer).path("code").asString());
            }
        }
        assertThat(wrong).as("answers that are neither %s nor POLICY_CHANGED", amount).isEmpty();
    }

    // E25_AC3

    @ParameterizedTest
    @EnumSource(value = Saved.class, mode = EnumSource.Mode.EXCLUDE, names = "NOTHING")
    void E25_AC3_a_repeated_issue_answers_the_policy_before_or_after_a_change(Saved saved) throws Exception {
        assertEachIsWhole(Read.ISSUE_AGAIN, 201, saved);
    }

    @ParameterizedTest
    @EnumSource(value = Saved.class, mode = EnumSource.Mode.EXCLUDE, names = "NOTHING")
    void E25_AC3_the_second_of_two_issues_at_once_answers_the_policy_before_or_after_a_change(Saved saved)
            throws Exception {
        assertEachIsWhole(Read.SECOND_ISSUE, 201, saved);
    }

    /** The change is stopped before each of its statements, so also when all of it is written and not yet saved. */
    @ParameterizedTest
    @EnumSource(value = Saved.class, names = {"ENDORSEMENT", "CANCELLATION"})
    void E25_AC1_AC2_AC3_a_read_does_not_wait_for_a_change_that_is_not_saved_yet(Saved saved) throws Exception {
        List<Read> reads = List.of(Read.OPEN, Read.PREVIEW_ENDORSEMENT, Read.PREVIEW_CANCELLATION, Read.ISSUE_AGAIN);
        int number = 1;
        while (true) {
            Reading shop = policyP("Unsaved Change Shop", newKey());
            List<Whole> before = reads.stream().map(read -> Whole.of(ask(read, shop).join())).toList();
            assertWhole(open(shop.policyId()), Saved.NOTHING);
            statements.before(number);
            CompletableFuture<?> change = save(saved, shop.policyId(), new ArrayList<>());
            if (!statements.stops(change)) {
                break;
            }
            // A read that waits for the change ends with a timeout: the change goes on only after all of them.
            assertThat(reads.stream().map(read -> Whole.of(ask(read, shop).join())).toList())
                    .as("the reads, with the change stopped before its statement %d", number).isEqualTo(before);
            statements.letGo();
            change.join();
            assertWhole(open(shop.policyId()), saved);
            number++;
        }
        assertThat(number).as("the change was stopped").isGreaterThan(1);
    }

    // E25_AC4

    static Stream<Arguments> E25_AC4_only_the_change_is_saved_and_the_old_etag_is_rejected() {
        return Stream.of(Read.values()).flatMap(read -> Stream.of(Saved.values())
                .filter(saved -> saved != Saved.NOTHING).map(saved -> Arguments.of(read, saved)));
    }

    @ParameterizedTest
    @MethodSource
    void E25_AC4_only_the_change_is_saved_and_the_old_etag_is_rejected(Read read, Saved saved) throws Exception {
        for (Stopped stopped : stoppedAtEachStatement(read, saved)) {
            Reading reading = stopped.reading();
            assertStored(reading, saved);

            problem(endorsements.endorse(reading.policyId(), 0, FIRST.withValue("700000.00")), 412, "POLICY_CHANGED");
            problem(cancellations.cancel(reading.policyId(), 0, CLOSED), 412, "POLICY_CHANGED");
            assertStored(reading, saved);
        }
    }

    // E25_AC5

    @Test
    void E25_AC5_a_policy_with_reversed_endorsements_is_read_complete_and_in_order() {
        String key = newKey();
        Reading shop = policyP("Complete Shop", key);
        String answered = fourVersionsAndSevenMovements(shop.policyId());

        for (HttpResponse<String> read : List.of(open(shop.policyId()), policies.issue(shop.quoteId(), key))) {
            assertFourVersionsAndSevenMovements(body(read));
            assertThat(read.body()).isEqualTo(answered);
            assertThat(etagOf(read)).isEqualTo("\"4\"");
        }
    }

    /** Its rows are stored last to first, so the order in the answer is not the one of the table by luck. */
    @Test
    void E25_AC5_the_order_is_the_one_of_the_numbers_and_not_the_one_of_the_table() throws Exception {
        String original = policyP("Backwards Shop", newKey()).policyId();
        fourVersionsAndSevenMovements(original);
        String copy = UUID.randomUUID().toString();
        DATABASE.execute("""
                insert into policy select c.* from policy p, jsonb_populate_record(p, jsonb_build_object(
                    'id', ?, 'number', 'NC-900001', 'quote_id', gen_random_uuid())) c where p.id = ?::uuid
                """, copy, original);
        for (String table : List.of("policy_version", "premium_movement")) {
            DATABASE.execute("insert into " + table + " select c.* from " + table + " t, jsonb_populate_record(t,"
                    + " jsonb_build_object('id', gen_random_uuid(), 'policy_id', ?)) c"
                    + " where t.policy_id = ?::uuid order by t.number desc", copy, original);
        }

        assertFourVersionsAndSevenMovements(policies.openPolicy(copy));
    }

    /** The previews and the repeated issue read a policy in the same way. */
    @ParameterizedTest
    @EnumSource(value = Read.class, mode = EnumSource.Mode.EXCLUDE, names = "SECOND_ISSUE")
    void E25_AC5_one_statement_reads_the_three_tables_whatever_the_number_of_versions(Read read) {
        Reading one = policyP("One Version Shop", newKey());
        Reading four = policyP("Four Versions Shop", newKey());
        fourVersionsAndSevenMovements(four.policyId());

        for (Reading shop : List.of(one, four)) {
            // Never stops: it only collects the statements.
            statements.before(Integer.MAX_VALUE);
            ask(read, shop).join();
            List<String> sent = statements.statements();
            statements.letGo();

            assertThat(sent).as("statements that read a policy")
                    .filteredOn(sql -> TABLE_OF_A_POLICY.matcher(sql).find())
                    .singleElement().asString().contains("policy_version", "premium_movement");
        }
    }

    // Helpers

    /** Policy P: Retail, 300,000.00, premium 630.00, from today, with the key of its issue. */
    private Reading policyP(String name, String key) {
        String quoteId = policies.retailQuote(name, TODAY);
        return new Reading(quoteId, issued(policies.issue(quoteId, key)).path("id").asString(), List.of(key), null);
    }

    private HttpResponse<String> open(String policyId) {
        return policies.get("/api/v1/policies/" + policyId);
    }

    private CompletableFuture<HttpResponse<String>> ask(Read read, Reading shop) {
        return switch (read) {
            case OPEN -> policies.getLater("/api/v1/policies/" + shop.policyId());
            case PREVIEW_ENDORSEMENT -> previews.endorsementLater(shop.policyId(), 0, FIRST.withValue("700000.00"));
            case PREVIEW_SAME_ENDORSEMENT -> previews.endorsementLater(shop.policyId(), 0, FIRST);
            case PREVIEW_CANCELLATION -> previews.cancellationLater(shop.policyId(), 0, CLOSED);
            case ISSUE_AGAIN, SECOND_ISSUE -> policies.issueLater(shop.quoteId(), shop.keys().getFirst());
        };
    }

    /**
     * Saves the change while the request is stopped before its first statement, then with a new policy before its
     * second one, and so on, until the request has no statement more.
     */
    private List<Stopped> stoppedAtEachStatement(Read read, Saved saved) throws Exception {
        List<Stopped> all = new ArrayList<>();
        while (true) {
            int number = all.size() + 1;
            Reading reading = read == Read.SECOND_ISSUE ? secondIssue(number) : asked(read, number);
            if (!statements.stops(reading.answer())) {
                assertThat(reading.answer().join().statusCode()).isIn(200, 201);
                break;
            }
            String place = "before statement " + number + ", "
                    + statements.statements().getLast().replaceFirst("^select .*? from", "select ... from");
            HttpResponse<String> before = ask(read.isPreview() ? read : Read.OPEN, reading).join();

            CompletableFuture<?> change = save(saved, reading.policyId(), reading.keys());
            // A read that locks its row makes the change wait. Then the change is saved after it.
            waitUntil("the change is saved or waits", () -> change.isDone() || DATABASE.waiting() > 0);
            statements.letGo();
            change.join();

            all.add(new Stopped(reading, place, before, reading.answer().join()));
        }
        statements.letGo();
        assertThat(all).as("statements before which the request was stopped").isNotEmpty();
        return all;
    }

    private Reading asked(Read read, int number) {
        Reading shop = policyP("One Moment Shop", newKey());
        statements.before(number);
        return new Reading(shop.quoteId(), shop.policyId(), new ArrayList<>(shop.keys()), ask(read, shop));
    }

    /** Both requests wait for the quote. One issues the policy, and the other one then finds its key used. */
    private Reading secondIssue(int number) throws Exception {
        String quoteId = policies.retailQuote("Two Issues Shop", TODAY);
        String key = newKey();
        CompletableFuture<HttpResponse<String>> one;
        CompletableFuture<HttpResponse<String>> other;
        try (RowLock _ = RowLock.ofQuote(DATABASE, quoteId)) {
            statements.beforeInTheOneThatLooksForItsKeyAgain(number);
            one = policies.issueLater(quoteId, key);
            other = policies.issueLater(quoteId, key);
            waitUntil("both issues wait for the quote", () -> DATABASE.waiting() == 2);
        }
        statements.stops(CompletableFuture.allOf(one, other));
        // The one that is not stopped always ends.
        CompletableFuture.anyOf(one, other).join();
        boolean oneIsFirst = one.isDone() && !isReplayed(one.join());
        HttpResponse<String> first = (oneIsFirst ? one : other).join();
        assertThat(isReplayed(first)).isFalse();
        assertWhole(first, 201, Saved.NOTHING);
        return new Reading(quoteId, body(first).path("id").asString(), new ArrayList<>(List.of(key)),
                oneIsFirst ? other : one);
    }

    /** Sends the change, and adds its keys to the ones of the policy. */
    private CompletableFuture<?> save(Saved saved, String policyId, List<String> keys) {
        String key = newKey();
        keys.add(key);
        return switch (saved) {
            case ENDORSEMENT -> endorsements.endorseLater(policyId, key, 0, FIRST).thenAccept(EndorsementClient::endorsed);
            case CANCELLATION -> cancellations.cancelLater(policyId, key, 0, CLOSED)
                    .thenAccept(EndorsementClient::endorsed);
            case REVERSED_ENDORSEMENT -> {
                String second = newKey();
                keys.add(second);
                yield endorsements.endorseLater(policyId, key, 0, FIRST).thenCompose(answer -> {
                    endorsed(answer);
                    return cancellations.cancelLater(policyId, second, 1, CLOSED.on("2027-06-06"));
                }).thenAccept(EndorsementClient::endorsed);
            }
            case NOTHING -> throw new IllegalArgumentException("nothing to save");
        };
    }

    private void assertEachIsWhole(Read read, int status, Saved saved) throws Exception {
        List<String> mixed = new ArrayList<>();
        for (Stopped stopped : stoppedAtEachStatement(read, saved)) {
            HttpResponse<String> after = open(stopped.reading().policyId());
            assertWhole(stopped.before(), Saved.NOTHING);
            assertWhole(after, saved);

            HttpResponse<String> answer = stopped.answer();
            assertThat(answer.statusCode()).as(answer.body()).isEqualTo(status);
            assertThat(isReplayed(answer)).isEqualTo(read != Read.OPEN);
            if (!List.of(Whole.of(stopped.before()), Whole.of(after)).contains(Whole.of(answer))) {
                mixed.add(stopped.place() + ": " + etagOf(answer) + " " + body(answer).path("status").asString() + " "
                        + versionsOf(body(answer)) + " " + movementsOf(body(answer)));
            }
        }
        assertThat(mixed).as("answers that mix the policy before and after the change").isEmpty();
    }

    private static void assertWhole(HttpResponse<String> response, Saved saved) {
        assertWhole(response, 200, saved);
    }

    private static void assertWhole(HttpResponse<String> response, int status, Saved saved) {
        assertThat(response.statusCode()).as(response.body()).isEqualTo(status);
        assertThat(etagOf(response)).isEqualTo(saved.etag);
        assertThat(body(response).path("status").asString()).isEqualTo(saved.status);
        assertThat(versionsOf(body(response))).isEqualTo(saved.versions);
        assertThat(movementsOf(body(response))).isEqualTo(saved.movements);
    }

    /** The rows of the policy are the ones of its issue and the change, and nothing else. */
    private static void assertStored(Reading reading, Saved saved) {
        String id = reading.policyId();
        assertThat(rows("select concat_ws(' ', number, insured_value, reversed) as text from policy_version"
                + " where policy_id = ?::uuid order by number", id))
                .isEqualTo(saved.versions.stream().map(version -> version.replaceFirst("(IN_FORCE|SCHEDULED)$", "f")
                        .replaceFirst("REVERSED$", "t")).toList());
        assertThat(rows("select concat_ws(' ', type, effective_date, amount) as text from premium_movement"
                + " where policy_id = ?::uuid order by number", id)).isEqualTo(saved.movements);
        assertThat(rows("select idempotency_key as text from idempotency_record where policy_id = ?::uuid", id))
                .containsExactlyInAnyOrderElementsOf(reading.keys());
        assertThat(rows("select concat('\"', version, '\"') as text from policy where quote_id = ?::uuid",
                reading.quoteId())).containsExactly(saved.etag);
    }

    private static List<String> rows(String sql, String parameter) {
        return DATABASE.query(sql, parameter).stream().map(row -> row.get("text")).toList();
    }

    /** Three endorsements, and a cancellation that reverses the last two. Returns the answer to the cancellation. */
    private String fourVersionsAndSevenMovements(String policyId) {
        endorsed(endorsements.endorse(policyId, 0, FIRST));
        endorsed(endorsements.endorse(policyId, 1, FIRST.withValue("700000.00").on("2027-08-01")));
        endorsed(endorsements.endorse(policyId, 2, FIRST.withValue("800000.00").on("2027-09-14")));
        HttpResponse<String> cancelled = cancellations.cancel(policyId, 3, CLOSED.on("2027-07-01"));
        endorsed(cancelled);
        return cancelled.body();
    }

    private static void assertFourVersionsAndSevenMovements(JsonNode policy) {
        assertThat(versionsOf(policy)).containsExactly("1 300000.00 IN_FORCE", "2 600000.00 SCHEDULED",
                "3 700000.00 REVERSED", "4 800000.00 REVERSED");
        assertThat(movementsOf(policy)).containsExactly("ISSUE 2026-12-23 630.00", "ENDORSEMENT 2027-06-24 376.96",
                "ENDORSEMENT 2027-08-01 91.13", "ENDORSEMENT 2027-09-14 63.29", "ENDORSEMENT 2027-09-14 -63.29",
                "ENDORSEMENT 2027-08-01 -91.13", "CANCELLATION 2027-07-01 -664.52");
    }

    private static List<String> versionsOf(JsonNode policy) {
        return texts(policy.path("versions"), "number", "insuredValue", "state");
    }

    private static List<String> movementsOf(JsonNode policy) {
        return texts(policy.path("movements"), "type", "effectiveDate", "amount");
    }

    private static List<String> texts(JsonNode items, String... fields) {
        return items.valueStream()
                .map(item -> String.join(" ", Stream.of(fields).map(field -> item.path(field).asString()).toList()))
                .toList();
    }

    /** The amount of the change, or the total of the cancellation. */
    private static String amountOf(HttpResponse<String> preview) {
        return body(preview).path("amount").asString() + body(preview).path("total").asString();
    }

    private static String etagOf(HttpResponse<String> response) {
        return String.join(",", response.headers().allValues("ETag"));
    }

    private static boolean isReplayed(HttpResponse<String> response) {
        return response.headers().allValues("Idempotency-Replayed").equals(List.of("true"));
    }

    /** The limit is only for a test that fails. */
    private static void waitUntil(String state, BooleanSupplier reached) throws InterruptedException {
        long limit = System.nanoTime() + Duration.ofSeconds(60).toNanos();
        while (!reached.getAsBoolean()) {
            assertThat(System.nanoTime()).as(state).isLessThan(limit);
            Thread.sleep(10);
        }
    }
}
