package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.CancellationClient.Cancellation.CLOSED;
import static com.northgate.acceptance.policy.EndorsementClient.Change.FIRST;
import static com.northgate.acceptance.policy.EndorsementClient.etag;
import static com.northgate.acceptance.policy.EndorsementClient.together;
import static com.northgate.acceptance.policy.PolicyClient.JSON;
import static com.northgate.acceptance.policy.PolicyClient.body;
import static com.northgate.acceptance.policy.PolicyClient.fieldsAndCodes;
import static com.northgate.acceptance.policy.PolicyClient.issued;
import static com.northgate.acceptance.policy.PolicyClient.newKey;
import static com.northgate.acceptance.policy.PolicyClient.problem;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.policy.CancellationClient.Cancellation;
import com.northgate.acceptance.policy.EndorsementClient.Change;
import com.northgate.app.NorthgateApplication;
import java.math.BigDecimal;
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
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.NullSource;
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

    // R04_AC2

    @ParameterizedTest
    @CsvSource({"2026-12-23, -630.00", "2027-12-22, -1.73"})
    void R04_AC2_the_refund_of_the_first_and_the_last_day(String date, String amount) {
        String id = policyP("Refund Shop");

        JsonNode after = cancelled(api.cancel(id, 0, CLOSED.on(date)));

        assertThat(after.path("cancelledFrom").asString()).isEqualTo(date);
        assertMovements(after, 1, "CANCELLATION " + date + " " + amount);
        assertStored(id, after, 1);
    }

    @ParameterizedTest
    @CsvSource({"2027-03-01, -630.00", "2028-02-28, -3.44", "2028-02-29, -1.72"})
    void R04_AC2_a_term_with_a_leap_day_has_366_days(String date, String amount) {
        clock.set("2027-03-01T09:00:00Z");
        String id = id(policies.issued(policies.retailQuote("Leap Shop", "2027-03-01")));

        JsonNode after = cancelled(api.cancel(id, 0, CLOSED.on(date)));

        assertMovements(after, 1, "CANCELLATION " + date + " " + amount);
    }

    // R04_AC3

    @ParameterizedTest
    @ValueSource(strings = {"2026-12-22", "2027-12-23"})
    void R04_AC3_a_day_outside_the_term_is_rejected(String date) {
        assertDateRejected(policyP("Outside Shop"), date, "2026-12-23", "2027-12-22");
    }

    @Test
    void R04_AC3_a_day_before_today_is_rejected() {
        String id = policyP("Past Shop");
        clock.set("2027-03-01T09:00:00Z");

        assertDateRejected(id, "2027-02-28", "2027-03-01", "2027-12-22");

        // 297 days left.
        assertMovements(cancelled(api.cancel(id, 0, CLOSED.on("2027-03-01"))), 1, "CANCELLATION 2027-03-01 -512.63");
    }

    @Test
    void R04_AC3_a_policy_that_has_not_started_is_cancelled_from_its_first_day() {
        String id = id(policies.issued(policies.retailQuote("Future Shop", "2027-01-10")));

        assertDateRejected(id, "2027-01-09", "2027-01-10", "2028-01-09");

        JsonNode after = cancelled(api.cancel(id, 0, CLOSED.on("2027-01-10")));
        assertMovements(after, 1, "CANCELLATION 2027-01-10 -630.00");
        assertNotInForce(after);
        clock.set("2027-01-10T09:00:00Z");
        assertNotInForce(policies.openPolicy(id));
    }

    @Test
    void R04_AC3_today_is_the_date_in_madrid() {
        String id = policyP("Midnight Shop");
        clock.set("2026-12-23T23:30:00Z");

        assertDateRejected(id, "2026-12-23", "2026-12-24", "2027-12-22");

        // 364 days left.
        assertMovements(cancelled(api.cancel(id, 0, CLOSED.on("2026-12-24"))), 1, "CANCELLATION 2026-12-24 -628.27");
    }

    @Test
    void R04_AC3_a_date_before_the_latest_change_is_accepted() {
        String id = policyP2("Earlier Shop");

        JsonNode after = cancelled(api.cancel(id, 1, CLOSED.on("2027-06-23")));

        // 183 days left of the premium of version 1.
        assertMovements(after, 2, "ENDORSEMENT 2027-06-24 -376.96", "CANCELLATION 2027-06-23 -315.86");
        assertStored(id, after, 2);
    }

    // R04_AC4

    @ParameterizedTest
    @ValueSource(strings = {"2026-12-23T09:15:30Z", "2027-09-14T09:00:00Z", "2027-12-23T09:00:00Z"})
    void R04_AC4_a_cancelled_policy_cannot_change(String now) {
        String id = policyP2("Final Shop");
        cancelled(api.cancel(id, 1, CLOSED));
        clock.set(now);

        for (Change change : List.of(FIRST.withValue("700000.00"), FIRST, FIRST.withValue("5000.00"), FIRST.on("2026-12-22"),
                FIRST.on("2027-09-14"), FIRST.on("2027-12-23"))) {
            assertRejected(id, () -> endorsements.endorse(id, 2, change), 422, "POLICY_CANCELLED");
        }
        for (String date : List.of("2027-09-14", "2027-09-15", "2027-12-22", "2026-12-22", "2027-12-23")) {
            assertRejected(id, () -> api.cancel(id, 2, CLOSED.on(date)), 422, "POLICY_CANCELLED");
        }
    }

    // R04_AC5

    @Test
    void R04_AC5_the_premium_stays_in_force_until_the_day_before() {
        String id = policyP2("Dated Shop");
        assertInForce(cancelled(api.cancel(id, 1, CLOSED)), "630.00", 1);

        clock.set("2027-06-23T22:00:00Z");
        assertInForce(policies.openPolicy(id), "1386.00", 2);
        // The last second of 13 September in Madrid, and the first one of the 14th.
        clock.set("2027-09-13T21:59:59Z");
        assertInForce(policies.openPolicy(id), "1386.00", 2);
        clock.set("2027-09-13T22:00:00Z");
        assertNotInForce(policies.openPolicy(id));
        clock.set("2027-12-22T09:00:00Z");
        assertNotInForce(policies.openPolicy(id));
        clock.set("2027-12-23T09:00:00Z");
        assertNotInForce(policies.openPolicy(id));
    }

    @Test
    void R04_AC5_a_policy_cancelled_from_today_is_not_in_force() {
        String id = policyP("Today Shop");

        assertNotInForce(cancelled(api.cancel(id, 0, CLOSED.on(TODAY))));
    }

    // R04_AC6, as in R03_AC7

    @ParameterizedTest
    @ValueSource(strings = {"effectiveDate", "reason"})
    void R04_AC6_every_field_is_required(String field) {
        String id = policyP("Empty Field Shop");

        ObjectNode missing = fields();
        missing.remove(field);
        assertInvalid(id, missing, field + " REQUIRED");
        ObjectNode empty = fields();
        empty.putNull(field);
        assertInvalid(id, empty, field + " REQUIRED");
        assertInvalid(id, fields().put(field, ""), field + " REQUIRED");
        assertInvalid(id, fields().put(field, "   "), field + " REQUIRED");
    }

    /** Without the field ({@code null}) or with an empty one. The date is before the endorsement of 24 June, which a cancellation reverses. */
    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "  "})
    void S40_AC1_a_cancellation_without_a_reason_reverses_no_endorsement(String reason) {
        String id = policyP2("No Reason Shop");
        ObjectNode request = fields().put("effectiveDate", "2027-03-01").put("reason", reason);
        if (reason == null) {
            request.remove("reason");
        }

        JsonNode problem = assertRejected(
                id, () -> api.cancel(id, newKey(), etag(1), JSON.writeValueAsString(request)), 400, "VALIDATION_FAILED");

        assertThat(fieldsAndCodes(problem)).containsExactly("reason REQUIRED");
        JsonNode after = cancelled(api.cancel(id, 1, CLOSED.on("2027-03-01")));
        assertThat(after.path("versions").valueStream().map(version -> version.path("state").asString())).contains("REVERSED");
        assertThat(after.path("movements")).hasSize(4);
    }

    @Test
    void R04_AC6_all_wrong_fields_are_in_one_answer() {
        String id = policyP("Wrong Fields Shop");

        assertInvalid(id, JSON.createObjectNode(), "effectiveDate REQUIRED", "reason REQUIRED");
        assertInvalid(id, JSON.createObjectNode().put("effectiveDate", "24/06/2027").put("reason", "r".repeat(501)),
                "effectiveDate INVALID_VALUE", "reason TOO_LONG");
        assertInvalid(id, fields().put("effectiveDate", "2027-02-30"), "effectiveDate INVALID_VALUE");
    }

    /** With a reversal, whose reason has the whole reason of the agent and more. */
    @Test
    void R04_AC6_a_reason_has_at_most_500_characters_after_trimming() {
        String id = policyP2("Long Reason Shop");
        String longest = "r".repeat(500);

        assertInvalid(id, fields().put("reason", longest + "r"), "reason TOO_LONG");

        JsonNode after = cancelled(api.cancel(id, 1, CLOSED.on("2027-06-06").because("  " + longest + "  ")));
        assertThat(reason(after, 3)).isEqualTo("Reversal of the endorsement from 2027-06-24 (version 2): " + longest);
        assertThat(reason(after, 4)).isEqualTo(longest);
        assertStored(id, after, 2);
    }

    @ParameterizedTest
    @ValueSource(ints = {0x00, 0x07, 0x1B, 0x7F})
    void R04_AC6_a_control_character_in_the_reason_is_invalid(int character) {
        String id = policyP("Control Shop");

        assertInvalid(id, fields().put("reason", "Shop" + (char) character + "closed"), "reason INVALID_FORMAT");
    }

    @Test
    void R04_AC6_line_breaks_and_tabs_are_part_of_the_reason() {
        String id = policyP("Two Lines Shop");
        String text = "Shop closed:\r\n\t- retired\n\t- sold";

        JsonNode after = cancelled(api.cancel(id, 0, CLOSED.because(text)));

        assertThat(reason(after, 2)).isEqualTo(text);
        assertStored(id, after, 1);
    }

    // R04_AC6, as in R03_AC4

    @ParameterizedTest
    @ValueSource(strings = {"\"0\"", "0", "1", "W/\"1\"", "*", "\"9\"", "", "\"01\"", "\"one\"", "\"99999999999999999999\""})
    void R04_AC6_only_the_exact_current_etag_is_accepted(String ifMatch) {
        String id = policyP2("Changed Shop");

        assertRejected(id, () -> api.cancel(id, newKey(), ifMatch, CLOSED.json()), 412, "POLICY_CHANGED");

        cancelled(api.cancel(id, newKey(), "\"1\"", CLOSED.json()));
    }

    @Test
    void R04_AC6_the_etag_is_required() {
        String id = policyP("Headerless Shop");

        assertRejected(id, () -> api.cancel(id, newKey(), null, CLOSED.json()), 428, "IF_MATCH_REQUIRED");
    }

    // R04_AC6, as in R03_AC8

    @Test
    void R04_AC6_the_same_key_returns_the_policy_and_stores_nothing() {
        String id = policyP2("Repeated Shop");
        String key = newKey();
        JsonNode first = cancelled(api.cancel(id, key, 1, CLOSED));

        assertReplayed(id, api.cancel(id, key, 1, CLOSED), 2);
        assertReplayed(id, api.cancel(id, key, 2, CLOSED), 2);
        // The hash is of the values, not of the text.
        assertReplayed(id, api.cancel(id, key, 1, CLOSED.because("  Shop closed ")), 2);
        assertReplayed(id, api.cancel(id, key, "\"1\"",
                "{ \"reason\":\"Shop closed\",\n \"effectiveDate\":\"2027-09-14\" }"), 2);

        assertThat(policies.openPolicy(id)).isEqualTo(first);
        assertThat(totalsOf(id)).isEqualTo("2 3 3");
        Map<String, String> stored = DATABASE.query(
                "select * from idempotency_record where idempotency_key = ?::uuid", key).getFirst();
        assertThat(stored).containsEntry("agent_id", "agent-a").containsEntry("operation", "CANCEL_POLICY")
                .containsEntry("policy_id", id);
        assertThat(stored.get("request_hash")).matches("[0-9a-fA-F]{64}");
    }

    @Test
    void R04_AC6_a_repeated_request_gets_the_policy_as_it_is_now() {
        String id = policyP2("Later Shop");
        String key = newKey();
        cancelled(api.cancel(id, key, 1, CLOSED));

        clock.set("2027-06-24T09:00:00Z");
        assertInForce(assertReplayed(id, api.cancel(id, key, 1, CLOSED), 2), "1386.00", 2);
        clock.set("2027-12-23T09:00:00Z");
        assertNotInForce(assertReplayed(id, api.cancel(id, key, 1, CLOSED), 2));
        assertThat(totalsOf(id)).isEqualTo("2 3 3");
    }

    @Test
    void R04_AC6_two_simultaneous_requests_with_the_same_key_cancel_the_policy_once() throws Exception {
        String id = policyP("Double Shop");
        String key = newKey();

        List<HttpResponse<String>> answers = together(DATABASE, List.of(id),
                List.of(() -> api.cancelLater(id, key, 0, CLOSED), () -> api.cancelLater(id, key, 0, CLOSED)));

        assertThat(answers.stream().map(CancelPolicyAcceptanceTest::cancelled).distinct().toList()).hasSize(1);
        assertThat(answers).allSatisfy(
                answer -> assertThat(answer.headers().allValues("ETag")).containsExactly("\"1\""));
        assertThat(answers.stream().filter(CancelPolicyAcceptanceTest::isReplayed).toList()).hasSize(1);
        assertThat(totalsOf(id)).isEqualTo("1 2 2");
    }

    @Test
    void R04_AC6_the_same_key_for_something_else_is_rejected() {
        String quote = policies.retailQuote("Key Shop", TODAY);
        String issueKey = newKey();
        String id = id(issued(policies.issue(quote, issueKey)));
        String endorseKey = newKey();
        endorsed(endorsements.endorse(id, endorseKey, 0, FIRST));
        String other = policyP("Other Key Shop");
        String key = newKey();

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

    @Test
    void R04_AC6_two_simultaneous_requests_with_the_same_key_and_other_policies_cancel_one() throws Exception {
        String one = policyP("One Shop");
        String two = policyP("Two Shop");
        String key = newKey();

        List<HttpResponse<String>> answers = together(DATABASE, List.of(one, two),
                List.of(() -> api.cancelLater(one, key, 0, CLOSED), () -> api.cancelLater(two, key, 0, CLOSED)));

        String winner = id(cancelled(withStatus(answers, 200)));
        problem(withStatus(answers, 422), 422, "IDEMPOTENCY_KEY_REUSED");
        String loser = winner.equals(one) ? two : one;
        assertThat(totalsOf(winner)).isEqualTo("1 2 2");
        assertThat(totalsOf(loser)).isEqualTo("1 1 1");
        cancelled(api.cancel(loser, 0, CLOSED));
    }

    @Test
    void R04_AC6_a_key_is_required() {
        String id = policyP("Keyless Shop");

        assertRejected(id, () -> api.cancel(id, null, "\"0\"", CLOSED.json()), 400, "IDEMPOTENCY_KEY_REQUIRED");
        assertRejected(id, () -> api.cancel(id, "", "\"0\"", CLOSED.json()), 400, "IDEMPOTENCY_KEY_REQUIRED");
    }

    @Test
    void R04_AC6_a_key_can_be_used_again_after_a_rejected_request() {
        String id = policyP("Free Key Shop");
        String key = newKey();

        problem(api.cancel(id, key, null, CLOSED.json()), 428, "IF_MATCH_REQUIRED");
        problem(api.cancel(id, key, "\"0\"", "{}"), 400, "VALIDATION_FAILED");
        problem(api.cancel(UUID.randomUUID().toString(), key, 0, CLOSED), 404, "POLICY_NOT_FOUND");
        problem(api.cancel(id, key, 9, CLOSED), 412, "POLICY_CHANGED");
        problem(api.cancel(id, key, 0, CLOSED.on("2027-12-23")), 422, "EFFECTIVE_DATE_OUT_OF_RANGE");

        HttpResponse<String> response = api.cancel(id, key, 0, CLOSED);
        cancelled(response);
        assertThat(isReplayed(response)).isFalse();
    }

    @Test
    void R04_AC6_an_expired_policy_cannot_be_cancelled() {
        String id = policyP("Expired Shop");

        clock.set("2027-12-22T23:00:00Z");

        for (String date : List.of("2027-12-23", "2027-12-22", TODAY)) {
            assertRejected(id, () -> api.cancel(id, 0, CLOSED.on(date)), 422, "POLICY_EXPIRED");
        }

        clock.set("2027-12-22T22:59:59Z");
        assertMovements(cancelled(api.cancel(id, 0, CLOSED.on("2027-12-22"))), 1, "CANCELLATION 2027-12-22 -1.73");
    }

    @Test
    void R04_AC6_an_unknown_policy_is_not_found() {
        Map<String, String> totals = DATABASE.totals();

        problem(api.cancel(UUID.randomUUID().toString(), 0, CLOSED), 404, "POLICY_NOT_FOUND");

        assertThat(DATABASE.totals()).isEqualTo(totals);
    }

    /** One request with everything wrong. Each step corrects what the step before was rejected for. */
    @Test
    void R04_AC6_the_first_rule_that_is_broken_is_the_answer() {
        String open = policyP("Everything Wrong Shop");
        String closed = policyP("Closed And Wrong Shop");
        String usedKey = newKey();
        cancelled(api.cancel(closed, usedKey, 0, CLOSED));
        String unknown = UUID.randomUUID().toString();
        Cancellation wrong = CLOSED.on("2026-12-22");
        clock.set("2027-12-23T09:00:00Z");

        problem(api.cancel(unknown, null, null, "{}"), 400, "IDEMPOTENCY_KEY_REQUIRED");
        problem(api.cancel(unknown, usedKey, null, "{}"), 428, "IF_MATCH_REQUIRED");
        problem(api.cancel(unknown, usedKey, "\"0\"", "{}"), 400, "VALIDATION_FAILED");
        problem(api.cancel(unknown, usedKey, 0, wrong), 404, "POLICY_NOT_FOUND");
        assertRejected(closed, () -> api.cancel(closed, usedKey, 0, wrong), 422, "IDEMPOTENCY_KEY_REUSED");
        assertRejected(closed, () -> api.cancel(closed, 0, wrong), 412, "POLICY_CHANGED");
        assertRejected(closed, () -> api.cancel(closed, 1, wrong), 422, "POLICY_CANCELLED");
        assertRejected(open, () -> api.cancel(open, 9, wrong), 412, "POLICY_CHANGED");
        assertRejected(open, () -> api.cancel(open, 0, wrong), 422, "POLICY_EXPIRED");
        clock.set(PolicyClock.START);
        assertRejected(open, () -> api.cancel(open, 0, wrong), 422, "EFFECTIVE_DATE_OUT_OF_RANGE");
    }

    // R04_AC7

    @Test
    void R04_AC7_an_endorsement_after_the_date_is_reversed() {
        String id = policyP2("Reversed Shop");
        JsonNode before = policies.openPolicy(id);
        List<Map<String, String>> movements = movementRows(id, 2);
        clock.set("2026-12-23T10:20:30.654321987Z");

        HttpResponse<String> response = api.cancel(id, 1, CLOSED.on("2027-06-06"));

        JsonNode after = cancelled(response);
        assertThat(response.headers().allValues("ETag")).containsExactly("\"2\"");
        assertThat(after.path("cancelledFrom").asString()).isEqualTo("2027-06-06");
        assertMovements(after, 2, "ENDORSEMENT 2027-06-24 -376.96", "CANCELLATION 2027-06-06 -345.21");
        assertThat(sum(after)).isEqualTo("284.79");
        assertThat(reason(after, 3)).isEqualTo("Reversal of the endorsement from 2027-06-24 (version 2): Shop closed");
        assertThat(reason(after, 4)).isEqualTo("Shop closed");
        for (int added : new int[] {2, 3}) {
            JsonNode movement = after.path("movements").path(added);
            assertThat(movement.path("recordedBy")).isEqualTo(JSON.readTree("{\"id\": \"agent-a\", \"name\": \"Agent A\"}"));
            assertThat(Instant.parse(movement.path("recordedAt").asString()))
                    .isEqualTo(Instant.parse("2026-12-23T10:20:30.654321Z"));
        }
        assertThat(after.path("movements").valueStream().map(movement -> movement.path("id").asString()).distinct())
                .hasSize(4);

        // Of the versions, only the state of the second one changes.
        assertThat(states(before)).containsExactly("IN_FORCE", "SCHEDULED");
        ArrayNode versions = (ArrayNode) before.path("versions").deepCopy();
        ((ObjectNode) versions.get(1)).put("state", "REVERSED");
        assertThat(after.path("versions")).isEqualTo(versions);
        for (int old : new int[] {0, 1}) {
            assertThat(after.path("movements").path(old)).isEqualTo(before.path("movements").path(old));
        }
        assertThat(movementRows(id, 2)).hasSize(2).isEqualTo(movements);
        assertStored(id, after, 2);
        assertThat(totalsOf(id)).isEqualTo("2 4 3");
    }

    @Test
    void R04_AC7_a_reversed_version_is_never_in_force() {
        String id = policyP2("Never In Force Shop");
        assertInForce(cancelled(api.cancel(id, 1, CLOSED.on("2027-06-06"))), "630.00", 1);

        clock.set("2027-06-05T09:00:00Z");
        assertInForce(policies.openPolicy(id), "630.00", 1);
        for (String now : List.of("2027-06-06T09:00:00Z", "2027-06-24T09:00:00Z", "2027-12-23T09:00:00Z")) {
            clock.set(now);
            assertNotInForce(policies.openPolicy(id));
        }
    }

    // R04_AC8

    @Test
    void R04_AC8_two_endorsements_after_the_date_are_reversed_newest_first() {
        String id = endorsedTwice("Twice Reversed Shop");

        JsonNode after = cancelled(api.cancel(id, 2, CLOSED.on("2027-06-06")));

        assertMovements(after, 3, "ENDORSEMENT 2027-09-14 207.12", "ENDORSEMENT 2027-06-24 -376.96",
                "CANCELLATION 2027-06-06 -345.21");
        assertThat(reason(after, 4)).isEqualTo("Reversal of the endorsement from 2027-09-14 (version 3): Shop closed");
        assertThat(reason(after, 5)).isEqualTo("Reversal of the endorsement from 2027-06-24 (version 2): Shop closed");
        assertThat(reason(after, 6)).isEqualTo("Shop closed");
        assertThat(states(after)).containsExactly("IN_FORCE", "REVERSED", "REVERSED");
        assertThat(sum(after)).isEqualTo("284.79");
        assertStored(id, after, 3);
    }

    @Test
    void R04_AC8_an_endorsement_on_the_date_is_not_reversed() {
        String id = endorsedTwice("Same Day Shop");

        JsonNode after = cancelled(api.cancel(id, 2, CLOSED.on("2027-06-24")));

        assertMovements(after, 3, "ENDORSEMENT 2027-09-14 207.12", "CANCELLATION 2027-06-24 -691.10");
        assertThat(states(after)).containsExactly("IN_FORCE", "NOT_IN_FORCE", "REVERSED");
        assertThat(sum(after)).isEqualTo("315.86");
        assertStored(id, after, 3);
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

    @Test
    void R04_AC10_a_cancellation_that_arrives_before_an_endorsement_wins() throws Exception {
        String id = policyP("Cancelled First Shop");

        List<HttpResponse<String>> answers = oneAfterTheOther(id,
                () -> api.cancelLater(id, newKey(), 0, CLOSED), () -> endorsements.endorseLater(id, newKey(), 0, FIRST));

        JsonNode policy = cancelled(withStatus(answers, 200));
        problem(withStatus(answers, 412), 412, "POLICY_CHANGED");
        // 100 days left of 630.00.
        assertMovements(policy, 1, "CANCELLATION 2027-09-14 -172.60");
        assertThat(totalsOf(id)).isEqualTo("1 2 2");
        assertStored(id, policy, 1);
    }

    @Test
    void R04_AC10_two_simultaneous_cancellations_cancel_the_policy_once() throws Exception {
        String id = policyP("Cancelled Twice Shop");

        List<HttpResponse<String>> answers = together(DATABASE, List.of(id), List.of(
                () -> api.cancelLater(id, newKey(), 0, CLOSED),
                () -> api.cancelLater(id, newKey(), 0, CLOSED.on("2027-06-06"))));

        JsonNode policy = cancelled(withStatus(answers, 200));
        problem(withStatus(answers, 412), 412, "POLICY_CHANGED");
        assertThat(totalsOf(id)).isEqualTo("1 2 2");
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

    /** P2 after a second endorsement, back to 300,000.00 from 2027-09-14: revision 2. */
    private String endorsedTwice(String name) {
        String id = policyP2(name);
        JsonNode policy = endorsed(endorsements.endorse(id, 1, FIRST.withValue("300000.00").on("2027-09-14")));
        assertMovements(policy, 2, "ENDORSEMENT 2027-09-14 -207.12");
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

    private static ObjectNode fields() {
        return (ObjectNode) JSON.readTree(CLOSED.json());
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

    private void assertInvalid(String id, ObjectNode fields, String... fieldsAndCodes) {
        JsonNode problem = assertRejected(
                id, () -> api.cancel(id, newKey(), "\"0\"", JSON.writeValueAsString(fields)), 400, "VALIDATION_FAILED");
        assertThat(fieldsAndCodes(problem)).containsExactlyInAnyOrder(fieldsAndCodes);
    }

    private void assertDateRejected(String id, String date, String min, String max) {
        JsonNode problem = assertRejected(id, () -> api.cancel(id, 0, CLOSED.on(date)), 422, "EFFECTIVE_DATE_OUT_OF_RANGE");
        assertThat(problem.get("params")).isEqualTo(JSON.valueToTree(Map.of("min", min, "max", max)));
        assertThat(fieldsAndCodes(problem)).containsExactly("effectiveDate OUT_OF_RANGE");
    }

    /** The answer is what opening the policy gives now, and nothing was stored. */
    private JsonNode assertReplayed(String id, HttpResponse<String> response, int revision) {
        JsonNode policy = cancelled(response);
        assertThat(response.headers().allValues("Idempotency-Replayed")).containsExactly("true");
        assertThat(response.headers().allValues("ETag")).containsExactly(etag(revision));
        assertStored(id, policy, revision);
        return policy;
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

    private static String sum(JsonNode policy) {
        return policy.path("movements").valueStream().map(movement -> new BigDecimal(movement.path("amount").asString()))
                .reduce(BigDecimal.ZERO, BigDecimal::add).toPlainString();
    }

    /** Of the movement with this number, from 1. */
    private static String reason(JsonNode policy, int number) {
        return policy.path("movements").path(number - 1).path("reason").asString();
    }

    private static List<String> states(JsonNode policy) {
        return policy.path("versions").valueStream().map(version -> version.path("state").asString()).toList();
    }

    /** The policy is cancelled, and only this version is in force. */
    private static void assertInForce(JsonNode policy, String premium, int number) {
        assertThat(policy.path("status").asString()).isEqualTo("CANCELLED");
        assertThat(policy.path("premiumInForce").asString()).isEqualTo(premium);
        assertThat(versionsInForce(policy)).containsExactly(number);
    }

    /** The policy is cancelled, and no version is in force. */
    private static void assertNotInForce(JsonNode policy) {
        assertThat(policy.path("status").asString()).isEqualTo("CANCELLED");
        assertThat(policy.has("premiumInForce")).isTrue();
        assertThat(policy.path("premiumInForce").isNull()).isTrue();
        assertThat(versionsInForce(policy)).isEmpty();
    }

    private static List<Integer> versionsInForce(JsonNode policy) {
        return policy.path("versions").valueStream()
                .filter(version -> version.required("state").asString().equals("IN_FORCE"))
                .map(version -> version.path("number").asInt()).toList();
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
