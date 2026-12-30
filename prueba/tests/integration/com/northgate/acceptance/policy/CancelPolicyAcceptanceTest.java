package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.CancellationClient.Cancellation.CLOSED;
import static com.northgate.acceptance.policy.EndorsementClient.Change.FIRST;
import static com.northgate.acceptance.policy.EndorsementClient.etag;
import static com.northgate.acceptance.policy.EndorsementClient.together;
import static com.northgate.acceptance.policy.PolicyClient.JSON;
import static com.northgate.acceptance.policy.PolicyClient.body;
import static com.northgate.acceptance.policy.PolicyClient.issued;
import static com.northgate.acceptance.policy.PolicyClient.newKey;
import static com.northgate.acceptance.policy.PolicyClient.problem;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.policy.CancellationClient.Cancellation;
import com.northgate.app.NorthgateApplication;
import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

/** The running API with its delivered configuration, from 23 December 2026. Uses only HTTP and SQL. */
@SpringBootTest(
        classes = {NorthgateApplication.class, PolicyClock.Replacement.class},
        webEnvironment = WebEnvironment.RANDOM_PORT)
class CancelPolicyAcceptanceTest {
    private static final String TODAY = "2026-12-23";
    private static final PolicyDatabase DATABASE = new PolicyDatabase();

    @LocalServerPort
    int port;

    @Autowired
    PolicyClock clock;

    private PolicyClient policies;
    private EndorsementClient endorsements;
    private CancellationClient api;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        DATABASE.properties().forEach((name, value) -> registry.add(name, () -> value));
    }

    @BeforeEach
    void start() {
        clock.set(PolicyClock.START);
        policies = new PolicyClient(port);
        endorsements = new EndorsementClient(port);
        api = new CancellationClient(port);
    }

    // R04_AC1

    @Test
    void R04_AC1_cancels_the_policy_and_refunds_the_premium_of_the_days_left() {
        String id = policyP2("Closed Shop");
        JsonNode before = policies.openPolicy(id);
        List<Map<String, String>> movements = movementRows(id, 2);
        clock.set("2026-12-23T10:20:30.654321987Z");

        HttpResponse<String> response = api.cancel(id, 1, CLOSED);

        JsonNode after = cancelled(response);
        assertThat(response.headers().firstValue("Content-Type").orElse("")).startsWith("application/json");
        assertThat(response.headers().allValues("ETag")).containsExactly("\"2\"");
        assertThat(response.headers().allValues("Idempotency-Replayed")).isEmpty();
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        JsonNode movement = after.path("movements").path(2);
        String movementId = movement.path("id").asString();
        assertThat(UUID.fromString(movementId)).hasToString(movementId);
        assertThat(before.path("movements").valueStream().map(other -> other.path("id").asString()))
                .hasSize(2).doesNotContain(movementId);
        String recordedAt = movement.path("recordedAt").asString();
        assertThat(recordedAt).endsWith("Z");
        assertThat(Instant.parse(recordedAt)).isEqualTo(Instant.parse("2026-12-23T10:20:30.654321Z"));

        // The whole body: everything else is as it was, also premiumInForce, both versions and the first movements.
        ObjectNode expected = (ObjectNode) before.deepCopy();
        expected.put("status", "CANCELLED").put("cancelledFrom", "2027-09-14");
        ((ArrayNode) expected.get("movements")).add(JSON.readTree("""
                {"id": "%s", "type": "CANCELLATION", "effectiveDate": "2027-09-14", "amount": "-379.73", "reason": "Shop closed",
                 "recordedBy": {"id": "agent-a", "name": "Agent A"}, "recordedAt": "%s"}
                """.formatted(movementId, recordedAt)));
        assertThat(expected.path("premiumInForce").asString()).isEqualTo("630.00");
        assertThat(after).isEqualTo(expected);
        assertStored(id, after, 2);
        assertThat(movementRows(id, 2)).hasSize(2).isEqualTo(movements);
        assertThat(totalsOf(id)).isEqualTo("2 3 3");
    }

    @Test
    void R04_AC6_a_missing_key_or_revision_and_a_key_of_something_else_are_rejected() {
        String quote = policies.retailQuote("Key Shop", TODAY);
        String issueKey = newKey();
        String id = id(issued(policies.issue(quote, issueKey)));
        String endorseKey = newKey();
        endorsed(endorsements.endorse(id, endorseKey, 0, FIRST));
        String other = policyP("Other Key Shop");
        String key = newKey();

        assertRejected(id, () -> api.cancel(id, null, "\"1\"", CLOSED.json()), 400, "IDEMPOTENCY_KEY_REQUIRED");
        assertRejected(id, () -> api.cancel(id, key, null, CLOSED.json()), 428, "IF_MATCH_REQUIRED");
        assertRejected(id, () -> api.cancel(id, issueKey, 1, CLOSED), 422, "IDEMPOTENCY_KEY_REUSED");
        // Also with the date and the reason of the endorsement.
        assertRejected(id, () -> api.cancel(id, endorseKey, 1, new Cancellation(FIRST.effectiveDate(), FIRST.reason())), 422,
                "IDEMPOTENCY_KEY_REUSED");
        cancelled(api.cancel(id, key, 1, CLOSED));

        for (Cancellation cancellation : List.of(CLOSED.on("2027-09-15"), CLOSED.because("Shop sold"))) {
            assertRejected(id, () -> api.cancel(id, key, 2, cancellation), 422, "IDEMPOTENCY_KEY_REUSED");
        }
        assertRejected(other, () -> api.cancel(other, key, 0, CLOSED), 422, "IDEMPOTENCY_KEY_REUSED");
        assertRejected(other, () -> endorsements.endorse(other, key, 0, FIRST), 422, "IDEMPOTENCY_KEY_REUSED");
    }

    // R04_AC9

    /** The database rejects one of the two new rows: the reversal, or the cancellation that comes after it. */
    @ParameterizedTest
    @ValueSource(strings = {"ENDORSEMENT", "CANCELLATION"})
    void R04_AC9_if_one_part_fails_nothing_is_stored(String rejected) throws SQLException {
        String id = policyP2("Broken Shop");
        String key = newKey();
        DATABASE.execute("""
                create function reject_movement() returns trigger language plpgsql as $$
                begin
                    raise exception 'rejected by the test';
                end
                $$
                """);
        DATABASE.execute("""
                create trigger reject_movement before insert on premium_movement for each row
                when (new.policy_id = '%s' and new.type = '%s') execute function reject_movement()
                """.formatted(UUID.fromString(id), rejected));
        try {
            assertRejected(id, () -> api.cancel(id, key, 1, CLOSED.on("2027-06-06")), 500, "INTERNAL_ERROR");
        } finally {
            DATABASE.execute("drop function reject_movement() cascade");
        }

        // The key is free, and the policy can still be cancelled.
        HttpResponse<String> response = api.cancel(id, key, 1, CLOSED.on("2027-06-06"));
        assertMovements(cancelled(response), 2, "ENDORSEMENT 2027-06-24 -376.96", "CANCELLATION 2027-06-06 -345.21");
        assertThat(isReplayed(response)).isFalse();
    }

    // R04_AC10

    @Test
    void R04_AC10_an_endorsement_that_arrives_before_a_cancellation_wins() throws Exception {
        String id = policyP("Endorsed First Shop");

        List<HttpResponse<String>> answers = oneAfterTheOther(id,
                () -> endorsements.endorseLater(id, newKey(), 0, FIRST), () -> api.cancelLater(id, newKey(), 0, CLOSED));

        JsonNode policy = endorsed(withStatus(answers, 200));
        problem(withStatus(answers, 412), 412, "POLICY_CHANGED");
        assertThat(policy.path("status").asString()).isEqualTo("ACTIVE");
        assertThat(policy.has("cancelledFrom")).isFalse();
        assertMovements(policy, 1, "ENDORSEMENT 2027-06-24 376.96");
        assertThat(totalsOf(id)).isEqualTo("2 2 2");
        assertStored(id, policy, 1);
    }

    // Helpers

    /** The ID of a new policy P of the story, with its own quote. */
    private String policyP(String name) {
        return id(policies.issued(policies.retailQuote(name, TODAY)));
    }

    /** P after R03_AC1: revision 1, 600,000.00 from 2027-06-24. */
    private String policyP2(String name) {
        String id = policyP(name);
        endorsed(endorsements.endorse(id, 0, FIRST));
        return id;
    }

    private static JsonNode endorsed(HttpResponse<String> response) {
        return EndorsementClient.endorsed(response);
    }

    private static JsonNode cancelled(HttpResponse<String> response) {
        assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
        JsonNode policy = body(response);
        assertThat(policy.path("status").asString()).isEqualTo("CANCELLED");
        return policy;
    }

    /** Both wait for the locked policy, the first one longer. PostgreSQL gives it to them in that order. */
    private static List<HttpResponse<String>> oneAfterTheOther(String id,
            Supplier<CompletableFuture<HttpResponse<String>>> first, Supplier<CompletableFuture<HttpResponse<String>>> second)
            throws Exception {
        List<HttpResponse<String>> answers = together(DATABASE, List.of(id), List.of(first, () -> {
            waitForOneRequest();
            return second.get();
        }));
        assertThat(answers.getFirst().statusCode()).as(answers.getFirst().body()).isEqualTo(200);
        return answers;
    }

    private static void waitForOneRequest() {
        long limit = System.nanoTime() + Duration.ofSeconds(10).toNanos();
        while (System.nanoTime() < limit) {
            if (!DATABASE.query("""
                    select pid from pg_stat_activity where wait_event_type = 'Lock' and datname = current_database()
                    """).isEmpty()) {
                return;
            }
            Thread.onSpinWait();
        }
        throw new AssertionError("The first request does not wait for the locked policy");
    }

    /** Nothing is stored, and the policy and its ETag do not change. */
    private JsonNode assertRejected(String id, Supplier<HttpResponse<String>> request, int status, String code) {
        Map<String, String> totals = DATABASE.totals();
        HttpResponse<String> before = policies.get("/api/v1/policies/" + id);
        assertThat(before.statusCode()).isEqualTo(200);

        HttpResponse<String> response = request.get();

        JsonNode problem = problem(response, status, code);
        assertThat(response.headers().allValues("Idempotency-Replayed")).isEmpty();
        assertThat(DATABASE.totals()).isEqualTo(totals);
        HttpResponse<String> after = policies.get("/api/v1/policies/" + id);
        assertThat(body(after)).isEqualTo(body(before));
        assertThat(after.headers().allValues("ETag")).hasSize(1).isEqualTo(before.headers().allValues("ETag"));
        return problem;
    }

    /** Opening the policy gives this body and revision. */
    private void assertStored(String id, JsonNode policy, int revision) {
        HttpResponse<String> opened = policies.get("/api/v1/policies/" + id);
        assertThat(opened.statusCode()).as(opened.body()).isEqualTo(200);
        assertThat(body(opened)).isEqualTo(policy);
        assertThat(opened.headers().allValues("ETag")).containsExactly(etag(revision));
    }

    /** The movements after the first {@code old} ones, in their order, as {@code CANCELLATION 2027-09-14 -379.73}. */
    private static void assertMovements(JsonNode policy, int old, String... added) {
        assertThat(policy.path("movements").valueStream().skip(old)
                .map(movement -> movement.path("type").asString() + " " + movement.path("effectiveDate").asString() + " "
                        + movement.path("amount").asString())
                .toList()).containsExactly(added);
    }

    /** Of the movement with this number, from 1. */
    private static String reason(JsonNode policy, int number) {
        return policy.path("movements").path(number - 1).path("reason").asString();
    }

    /** The first movements as they are in the database. PostgreSQL changes xmin when something writes a row again. */
    private static List<Map<String, String>> movementRows(String policyId, int upTo) {
        return DATABASE.query("select *, xmin::text as written_by from premium_movement where number <= " + upTo
                + " and policy_id = ?::uuid order by number", policyId);
    }

    /** The versions, movements and keys of one policy, for example {@code 1 1 1} after its issue. */
    private static String totalsOf(String policyId) {
        return DATABASE.query("""
                select concat_ws(' ', (select count(*) from policy_version where policy_id = p.id),
                    (select count(*) from premium_movement where policy_id = p.id),
                    (select count(*) from idempotency_record where policy_id = p.id)) as totals
                from policy p where id = ?::uuid
                """, policyId).getFirst().get("totals");
    }

    private static boolean isReplayed(HttpResponse<String> response) {
        return response.headers().firstValue("Idempotency-Replayed").isPresent();
    }

    private static HttpResponse<String> withStatus(List<HttpResponse<String>> answers, int status) {
        List<HttpResponse<String>> found = answers.stream().filter(answer -> answer.statusCode() == status).toList();
        assertThat(found).as("answers with %s in %s", status, answers.stream().map(HttpResponse::body).toList()).hasSize(1);
        return found.getFirst();
    }

    private static String id(JsonNode policy) {
        return policy.path("id").asString();
    }
}
