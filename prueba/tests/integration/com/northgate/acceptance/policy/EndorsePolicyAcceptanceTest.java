package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.EndorsementClient.Change.FIRST;
import static com.northgate.acceptance.policy.EndorsementClient.endorsed;
import static com.northgate.acceptance.policy.EndorsementClient.etag;
import static com.northgate.acceptance.policy.EndorsementClient.together;
import static com.northgate.acceptance.policy.PolicyClient.JSON;
import static com.northgate.acceptance.policy.PolicyClient.body;
import static com.northgate.acceptance.policy.PolicyClient.fieldsAndCodes;
import static com.northgate.acceptance.policy.PolicyClient.issued;
import static com.northgate.acceptance.policy.PolicyClient.newKey;
import static com.northgate.acceptance.policy.PolicyClient.problem;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.policy.EndorsementClient.Change;
import com.northgate.app.NorthgateApplication;
import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.UUID;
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
class EndorsePolicyAcceptanceTest {

    private static final String TODAY = "2026-12-23";
    private static final PolicyDatabase DATABASE = new PolicyDatabase();

    @LocalServerPort
    int port;

    @Autowired
    PolicyClock clock;

    private PolicyClient policies;
    private EndorsementClient api;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        DATABASE.properties().forEach((name, value) -> registry.add(name, () -> value));
    }

    @BeforeEach
    void start() {
        clock.set(PolicyClock.START);
        policies = new PolicyClient(port);
        api = new EndorsementClient(port);
    }

    // R03_AC1

    @Test
    void R03_AC1_adds_a_version_and_a_movement() {
        JsonNode before = policyP("First Shop");
        String id = id(before);
        clock.set("2026-12-23T10:20:30.654321987Z");

        HttpResponse<String> response = api.endorse(id, 0, FIRST);

        JsonNode after = endorsed(response);
        assertThat(response.headers().firstValue("Content-Type").orElse("")).startsWith("application/json");
        assertThat(response.headers().allValues("ETag")).containsExactly("\"1\"");
        assertThat(response.headers().allValues("Idempotency-Replayed")).isEmpty();
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        JsonNode movement = after.path("movements").path(1);
        String movementId = movement.path("id").asString();
        assertThat(UUID.fromString(movementId)).hasToString(movementId);
        assertThat(movementId).isNotEqualTo(before.path("movements").path(0).path("id").asString());
        String recordedAt = movement.path("recordedAt").asString();
        assertThat(recordedAt).endsWith("Z");
        assertThat(Instant.parse(recordedAt)).isEqualTo(Instant.parse("2026-12-23T10:20:30.654321Z"));

        // The whole body: everything else is as it was, also premiumInForce, version 1 and the first movement.
        ObjectNode expected = (ObjectNode) before.deepCopy();
        ((ArrayNode) expected.get("versions")).add(JSON.readTree("""
                {"number": 2, "insuredValue": "600000.00", "annualPremium": "1386.00", "effectiveFrom": "2027-06-24",
                 "state": "SCHEDULED",
                 "rating": {"ratePerThousand": "2.10", "loadingThreshold": "500000.00", "loadingFactor": "1.10",
                   "minimumPremium": "150.00", "loadingApplied": true, "minimumApplied": false}}
                """));
        ((ArrayNode) expected.get("movements")).add(JSON.readTree("""
                {"id": "%s", "type": "ENDORSEMENT", "effectiveDate": "2027-06-24", "amount": "376.96", "reason": "New stock",
                 "recordedBy": {"id": "agent-a", "name": "Agent A"}, "recordedAt": "%s"}
                """.formatted(movementId, recordedAt)));
        assertThat(expected.path("premiumInForce").asString()).isEqualTo("630.00");
        assertThat(after).isEqualTo(expected);
        assertStored(id, after, 1);
    }

    @Test
    void R03_AC1_the_new_version_is_in_force_from_its_date_in_madrid() {
        String id = id(policyP("Dated Shop"));
        endorsed(api.endorse(id, 0, FIRST));

        clock.set("2027-06-23T21:59:59Z");
        assertInForce(policies.openPolicy(id), "630.00", 1);
        clock.set("2027-06-23T22:00:00Z");
        assertInForce(policies.openPolicy(id), "1386.00", 2);
        clock.set("2027-12-22T22:59:59Z");
        assertInForce(policies.openPolicy(id), "1386.00", 2);
    }

    @Test
    void R03_AC1_the_stored_version_and_movement_are_not_written_again() {
        String id = id(policyP("Untouched Shop"));
        List<Map<String, String>> version = firstRow("policy_version", id);
        List<Map<String, String>> movement = firstRow("premium_movement", id);

        endorsed(api.endorse(id, 0, FIRST));
        endorsed(api.endorse(id, 1, FIRST.withValue("700000.00")));

        assertThat(firstRow("policy_version", id)).hasSize(1).isEqualTo(version);
        assertThat(firstRow("premium_movement", id)).hasSize(1).isEqualTo(movement);
        assertThat(totalsOf(id)).isEqualTo("3 3 3");
    }

    // R03_AC2

    @ParameterizedTest
    @CsvSource({
        "RETAIL_SHOP, 600000.00, 1386.00, 300000.00, 2027-06-24, 630.00,  -376.96, false, false",
        "OFFICE,       10000.00,  150.00,  20000.00, 2027-06-24, 150.00,     0.00, false, true",
        // The premium of 500,004 is rounded before the difference: without that it would be 847.69.
        "RESTAURANT,  300000.00, 1020.00, 500004.00, 2026-12-24, 1870.01,  847.68, true,  false"
    })
    void R03_AC2_the_movement_is_proportional_to_the_days_left(String type, String from, String oldPremium, String to,
            String date, String newPremium, String amount, boolean loading, boolean minimum) {
        JsonNode before = policies.issued(policies.quote("Proportional " + type, type, from, TODAY));
        assertThat(before.path("premiumInForce").asString()).isEqualTo(oldPremium);

        JsonNode after = endorsed(api.endorse(id(before), 0, new Change(to, date, "Other value")));

        assertVersion(after, 2, to, newPremium, date);
        JsonNode rating = after.path("versions").path(1).path("rating");
        assertThat(rating.path("loadingApplied").asBoolean()).isEqualTo(loading);
        assertThat(rating.path("minimumApplied").asBoolean()).isEqualTo(minimum);
        assertMovement(after, 2, amount, date);
        assertStored(id(before), after, 1);
    }

    // R03_AC3

    @ParameterizedTest
    @CsvSource({"2026-12-23, 756.00", "2027-12-22, 2.07"})
    void R03_AC3_the_first_and_the_last_day_are_accepted(String date, String amount) {
        String id = id(policyP("Limit Shop"));

        JsonNode after = endorsed(api.endorse(id, 0, FIRST.on(date)));

        assertMovement(after, 2, amount, date);
        assertInForce(after, date.equals(TODAY) ? "1386.00" : "630.00", date.equals(TODAY) ? 2 : 1);
    }

    @ParameterizedTest
    @ValueSource(strings = {"2026-12-22", "2027-12-23"})
    void R03_AC3_a_day_outside_the_term_is_rejected(String date) {
        String id = id(policyP("Outside Shop"));

        assertDateRejected(id, date, "2026-12-23", "2027-12-22");
    }

    @Test
    void R03_AC3_a_day_before_today_is_rejected() {
        String id = id(policyP("Past Shop"));
        clock.set("2027-03-01T09:00:00Z");

        assertDateRejected(id, "2027-02-28", "2027-03-01", "2027-12-22");

        // 297 days left.
        assertMovement(endorsed(api.endorse(id, 0, FIRST.on("2027-03-01"))), 2, "615.16", "2027-03-01");
    }

    @Test
    void R03_AC3_a_policy_that_has_not_started_changes_from_its_first_day() {
        String id = id(policies.issued(policies.retailQuote("Future Shop", "2027-01-10")));

        assertDateRejected(id, "2027-01-09", "2027-01-10", "2028-01-09");

        JsonNode after = endorsed(api.endorse(id, 0, FIRST.on("2027-01-10")));
        assertMovement(after, 2, "756.00", "2027-01-10");
        assertThat(after.path("premiumInForce").isNull()).as("the term has not started").isTrue();
    }

    @Test
    void R03_AC3_today_is_the_date_in_madrid() {
        String id = id(policyP("Midnight Shop"));
        clock.set("2026-12-23T23:30:00Z");

        assertDateRejected(id, "2026-12-23", "2026-12-24", "2027-12-22");

        assertMovement(endorsed(api.endorse(id, 0, FIRST.on("2026-12-24"))), 2, "753.93", "2026-12-24");
    }

    // R03_AC4

    @ParameterizedTest
    @ValueSource(strings = {
        "\"0\"", "0", "1", "W/\"1\"", "*", "\"9\"", "", "\"\"", "\"01\"", "\"+1\"", "\"-1\"", "\"1", "\"1\", \"0\"", "\"one\"",
        "\"99999999999999999999\""
    })
    void R03_AC4_only_the_exact_current_etag_is_accepted(String ifMatch) {
        String id = endorsedP("Changed Shop");
        String other = FIRST.withValue("700000.00").json();

        assertRejected(id, () -> api.endorse(id, newKey(), ifMatch, other), 412, "POLICY_CHANGED");

        assertThat(endorsed(api.endorse(id, newKey(), "\"1\"", other)).path("versions").size()).isEqualTo(3);
    }

    @Test
    void R03_AC4_the_header_is_required() {
        String id = id(policyP("Headerless Shop"));

        assertRejected(id, () -> api.endorse(id, newKey(), null, FIRST.json()), 428, "IF_MATCH_REQUIRED");
    }

    @Test
    void R03_AC4_the_revision_grows_by_one_with_each_endorsement() {
        String id = id(policyP("Growing Shop"));

        for (int revision = 0; revision < 3; revision++) {
            HttpResponse<String> response = api.endorse(id, revision, FIRST.withValue((600000 + revision) + ".00"));

            assertThat(endorsed(response).path("versions").size()).isEqualTo(revision + 2);
            assertThat(response.headers().allValues("ETag")).containsExactly(etag(revision + 1));
            assertStored(id, body(response), revision + 1);
        }
    }

    @Test
    void R03_AC4_two_simultaneous_requests_with_different_keys_change_the_policy_once() throws Exception {
        String id = id(policyP("Race Shop"));

        List<HttpResponse<String>> answers = together(DATABASE, List.of(id), List.of(
                () -> api.endorseLater(id, newKey(), 0, FIRST),
                () -> api.endorseLater(id, newKey(), 0, FIRST.withValue("700000.00"))));

        HttpResponse<String> saved = withStatus(answers, 200);
        problem(withStatus(answers, 412), 412, "POLICY_CHANGED");
        assertThat(totalsOf(id)).isEqualTo("2 2 2");
        assertStored(id, body(saved), 1);
    }

    // R03_AC5

    @Test
    void R03_AC5_a_change_before_the_latest_one_is_rejected() {
        String id = endorsedP("Ordered Shop");

        JsonNode problem = assertRejected(
                id, () -> api.endorse(id, 1, FIRST.withValue("300000.00").on("2027-06-23")), 422, "CHANGE_BEFORE_LATEST");

        assertThat(problem.get("params")).isEqualTo(JSON.readTree("{\"latest\": \"2027-06-24\"}"));
        assertThat(fieldsAndCodes(problem)).containsExactly("effectiveDate INVALID_VALUE");
    }

    @Test
    void R03_AC5_a_second_change_on_the_same_day_wins() {
        String id = endorsedP("Same Day Shop");

        JsonNode after = endorsed(api.endorse(id, 1, FIRST.withValue("300000.00")));

        assertVersion(after, 3, "300000.00", "630.00", "2027-06-24");
        assertMovement(after, 3, "-376.96", "2027-06-24");
        assertStored(id, after, 2);
        clock.set("2027-06-24T09:00:00Z");
        assertInForce(policies.openPolicy(id), "630.00", 3);
    }

    // R03_AC6

    @ParameterizedTest
    @ValueSource(strings = {"300000", "300000.00"})
    void R03_AC6_the_same_value_is_rejected(String value) {
        String id = id(policyP("Same Value Shop"));

        assertUnchanged(id, 0, value);
    }

    @Test
    void R03_AC6_the_value_is_compared_with_the_newest_version() {
        String id = endorsedP("Newest Value Shop");

        assertUnchanged(id, 1, "600000");

        // The value of the version in force today.
        JsonNode after = endorsed(api.endorse(id, 1, FIRST.withValue("300000.00")));
        assertVersion(after, 3, "300000.00", "630.00", "2027-06-24");
    }

    @ParameterizedTest
    @ValueSource(strings = {"9999.99", "2000000.01"})
    void R03_AC6_a_value_outside_the_limits_is_rejected(String value) {
        String id = id(policyP("Wrong Value Shop"));

        JsonNode problem =
                assertRejected(id, () -> api.endorse(id, 0, FIRST.withValue(value)), 422, "INSURED_VALUE_OUT_OF_RANGE");

        assertThat(problem.get("params")).isEqualTo(JSON.readTree("{\"min\": \"10000.00\", \"max\": \"2000000.00\"}"));
        assertThat(fieldsAndCodes(problem)).containsExactly("insuredValue OUT_OF_RANGE");
    }

    @ParameterizedTest
    @CsvSource({"10000.00, 150.00, -480.00", "2000000.00, 4620.00, 3990.00"})
    void R03_AC6_the_limits_are_accepted(String value, String premium, String amount) {
        String id = id(policyP("Limit Value Shop"));

        JsonNode after = endorsed(api.endorse(id, 0, FIRST.withValue(value).on(TODAY)));

        assertVersion(after, 2, value, premium, TODAY);
        assertMovement(after, 2, amount, TODAY);
    }

    // R03_AC7

    @ParameterizedTest
    @ValueSource(strings = {"insuredValue", "effectiveDate", "reason"})
    void R03_AC7_every_field_is_required(String field) {
        String id = id(policyP("Empty Field Shop"));

        ObjectNode missing = fields();
        missing.remove(field);
        assertInvalid(id, missing, field + " REQUIRED");
        ObjectNode empty = fields();
        empty.putNull(field);
        assertInvalid(id, empty, field + " REQUIRED");
        assertInvalid(id, fields().put(field, ""), field + " REQUIRED");
        assertInvalid(id, fields().put(field, "   "), field + " REQUIRED");
    }

    /** Without the field ({@code null}) or with an empty one. */
    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "  "})
    void S40_AC1_an_endorsement_without_a_reason_stores_nothing(String reason) {
        String id = id(policyP("No Reason Shop"));
        ObjectNode request = fields().put("reason", reason);
        if (reason == null) {
            request.remove("reason");
        }

        assertInvalid(id, request, "reason REQUIRED");

        assertVersion(endorsed(api.endorse(id, 0, FIRST)), 2, "600000.00", "1386.00", "2027-06-24");
    }

    @Test
    void R03_AC7_all_wrong_fields_are_in_one_answer() {
        String id = id(policyP("Wrong Fields Shop"));

        assertInvalid(id, JSON.createObjectNode(), "effectiveDate REQUIRED", "insuredValue REQUIRED", "reason REQUIRED");
        assertInvalid(id, JSON.createObjectNode().put("insuredValue", "600,000").put("effectiveDate", "24/06/2027")
                .put("reason", "r".repeat(501)), "effectiveDate INVALID_VALUE", "insuredValue INVALID_FORMAT", "reason TOO_LONG");
    }

    @Test
    void R03_AC7_a_reason_has_at_most_500_characters_after_trimming() {
        String id = id(policyP("Long Reason Shop"));

        assertInvalid(id, fields().put("reason", "r".repeat(501)), "reason TOO_LONG");

        JsonNode after = endorsed(api.endorse(id, 0, FIRST.because("  " + "r".repeat(500) + "  ")));
        assertThat(after.path("movements").path(1).path("reason").asString()).isEqualTo("r".repeat(500));
        assertStored(id, after, 1);
    }

    @ParameterizedTest
    @ValueSource(ints = {0x00, 0x07, 0x1B, 0x7F})
    void R03_AC7_a_control_character_in_the_reason_is_invalid(int character) {
        String id = id(policyP("Control Shop"));

        assertInvalid(id, fields().put("reason", "New" + (char) character + "stock"), "reason INVALID_FORMAT");
    }

    @Test
    void R03_AC7_line_breaks_and_tabs_are_part_of_the_reason() {
        String id = id(policyP("Two Lines Shop"));
        String reason = "New stock:\r\n\t- shelves\n\t- fridge";

        JsonNode after = endorsed(api.endorse(id, 0, FIRST.because(reason)));

        assertThat(after.path("movements").path(1).path("reason").asString()).isEqualTo(reason);
        assertStored(id, after, 1);
    }

    @ParameterizedTest
    @ValueSource(strings = {"600000.001", "600,000", "-1", "1e5"})
    void R03_AC7_an_insured_value_that_is_not_an_amount_is_invalid(String value) {
        String id = id(policyP("No Amount Shop"));

        assertInvalid(id, fields().put("insuredValue", value), "insuredValue INVALID_FORMAT");
    }

    @ParameterizedTest
    @ValueSource(strings = {"600,000.00", "600.000,00", "600000,00", "600 000", "€600000", " 600,000.00 ", "\u00a0600000"})
    void S31_AC5_an_amount_with_separators_or_a_sign_is_never_corrected(String value) {
        String id = id(policyP("Separators Shop"));

        assertInvalid(id, fields().put("insuredValue", value), "insuredValue INVALID_FORMAT");
    }

    @Test
    void S31_AC5_spaces_around_the_amount_do_not_count_also_for_a_repeated_key() {
        String withSpaces = id(policyP("Spaces Shop"));
        String key = newKey();

        JsonNode policy = endorsed(api.endorse(withSpaces, key, 0, FIRST.withValue(" 600000 ")));

        assertVersion(policy, 2, "600000.00", "1386.00", "2027-06-24");
        assertReplayed(withSpaces, api.endorse(withSpaces, key, 0, FIRST), 1);
        assertReplayed(withSpaces, api.endorse(withSpaces, key, 0, FIRST.withValue("  600000.0 ")), 1);
        assertThat(totalsOf(withSpaces)).isEqualTo("2 2 2");
        assertRejected(withSpaces, () -> api.endorse(withSpaces, key, 0, FIRST.withValue(" 600000.01 ")), 422,
                "IDEMPOTENCY_KEY_REUSED");

        // The other way round: first without spaces.
        String without = id(policyP("No Spaces Shop"));
        String other = newKey();
        endorsed(api.endorse(without, other, 0, FIRST));
        assertReplayed(without, api.endorse(without, other, 0, FIRST.withValue(" 600000 ")), 1);
        assertUnchanged(without, 1, " 600000 ");
    }

    @ParameterizedTest
    @ValueSource(strings = {"2027-02-30", "24/06/2027"})
    void R03_AC7_an_effective_date_that_does_not_exist_is_invalid(String date) {
        String id = id(policyP("No Date Shop"));

        assertInvalid(id, fields().put("effectiveDate", date), "effectiveDate INVALID_VALUE");
    }

    // R03_AC8

    @Test
    void R03_AC8_the_same_key_returns_the_policy_and_stores_nothing() {
        String id = id(policyP("Repeated Shop"));
        String key = newKey();
        JsonNode first = endorsed(api.endorse(id, key, 0, FIRST));

        assertReplayed(id, api.endorse(id, key, 0, FIRST), 1);
        assertReplayed(id, api.endorse(id, key, 1, FIRST), 1);
        // The hash is of the values, not of the text.
        assertReplayed(id, api.endorse(id, key, 0, FIRST.withValue("600000")), 1);
        assertReplayed(id, api.endorse(id, key, 0, FIRST.because("  New stock ")), 1);
        assertReplayed(id, api.endorse(id, key, "\"0\"",
                "{ \"reason\":\"New stock\",\n \"effectiveDate\":\"2027-06-24\", \"insuredValue\":\"600000.00\" }"), 1);

        assertThat(policies.openPolicy(id)).isEqualTo(first);
        assertThat(totalsOf(id)).isEqualTo("2 2 2");
        Map<String, String> stored = DATABASE.query(
                "select * from idempotency_record where idempotency_key = ?::uuid", key).getFirst();
        assertThat(stored).containsEntry("agent_id", "agent-a").containsEntry("operation", "ENDORSE_POLICY")
                .containsEntry("policy_id", id);
        assertThat(stored.get("request_hash")).matches("[0-9a-fA-F]{64}");
    }

    @Test
    void R03_AC8_a_repeated_request_gets_the_policy_as_it_is_now() {
        String id = id(policyP("Later Shop"));
        String key = newKey();
        endorsed(api.endorse(id, key, 0, FIRST));
        endorsed(api.endorse(id, 1, FIRST.withValue("700000.00")));

        assertThat(assertReplayed(id, api.endorse(id, key, 0, FIRST), 2).path("versions").size()).isEqualTo(3);

        clock.set("2027-12-23T09:00:00Z");
        assertThat(assertReplayed(id, api.endorse(id, key, 0, FIRST), 2).path("status").asString()).isEqualTo("EXPIRED");
        assertThat(totalsOf(id)).isEqualTo("3 3 3");
    }

    @Test
    void R03_AC8_two_simultaneous_requests_with_the_same_key_change_the_policy_once() throws Exception {
        String id = id(policyP("Double Shop"));
        String key = newKey();

        List<HttpResponse<String>> answers = together(DATABASE, List.of(id),
                List.of(() -> api.endorseLater(id, key, 0, FIRST), () -> api.endorseLater(id, key, 0, FIRST)));

        assertThat(answers.stream().map(EndorsementClient::endorsed).distinct().toList()).hasSize(1);
        assertThat(answers).allSatisfy(
                answer -> assertThat(answer.headers().allValues("ETag")).containsExactly("\"1\""));
        assertThat(answers.stream().filter(EndorsePolicyAcceptanceTest::isReplayed).toList()).hasSize(1);
        assertThat(totalsOf(id)).isEqualTo("2 2 2");
    }

    @Test
    void R03_AC8_the_same_key_for_something_else_is_rejected() {
        String quote = policies.retailQuote("Key Shop", TODAY);
        String issueKey = newKey();
        String id = id(issued(policies.issue(quote, issueKey)));
        String other = id(policyP("Other Key Shop"));
        String key = newKey();

        assertRejected(id, () -> api.endorse(id, issueKey, 0, FIRST), 422, "IDEMPOTENCY_KEY_REUSED");
        endorsed(api.endorse(id, key, 0, FIRST));

        for (Change change : List.of(FIRST.withValue("600000.01"), FIRST.on("2027-06-25"), FIRST.because("Old stock"))) {
            assertRejected(id, () -> api.endorse(id, key, 1, change), 422, "IDEMPOTENCY_KEY_REUSED");
        }
        assertRejected(other, () -> api.endorse(other, key, 0, FIRST), 422, "IDEMPOTENCY_KEY_REUSED");
    }

    @Test
    void R03_AC8_two_simultaneous_requests_with_the_same_key_and_other_policies_change_one() throws Exception {
        String one = id(policyP("One Shop"));
        String two = id(policyP("Two Shop"));
        String key = newKey();

        List<HttpResponse<String>> answers = together(DATABASE, List.of(one, two),
                List.of(() -> api.endorseLater(one, key, 0, FIRST), () -> api.endorseLater(two, key, 0, FIRST)));

        String winner = id(endorsed(withStatus(answers, 200)));
        problem(withStatus(answers, 422), 422, "IDEMPOTENCY_KEY_REUSED");
        String loser = winner.equals(one) ? two : one;
        assertThat(totalsOf(winner)).isEqualTo("2 2 2");
        assertThat(totalsOf(loser)).isEqualTo("1 1 1");
        assertThat(endorsed(api.endorse(loser, 0, FIRST)).path("versions").size()).isEqualTo(2);
    }

    @Test
    void R03_AC8_a_key_is_required() {
        String id = id(policyP("Keyless Shop"));

        assertRejected(id, () -> api.endorse(id, null, "\"0\"", FIRST.json()), 400, "IDEMPOTENCY_KEY_REQUIRED");
        assertRejected(id, () -> api.endorse(id, "", "\"0\"", FIRST.json()), 400, "IDEMPOTENCY_KEY_REQUIRED");
    }

    @Test
    void R03_AC8_a_key_can_be_used_again_after_a_rejected_request() {
        String id = id(policyP("Free Key Shop"));
        String key = newKey();

        problem(api.endorse(id, key, null, FIRST.json()), 428, "IF_MATCH_REQUIRED");
        problem(api.endorse(id, key, "\"0\"", "{}"), 400, "VALIDATION_FAILED");
        problem(api.endorse(UUID.randomUUID().toString(), key, 0, FIRST), 404, "POLICY_NOT_FOUND");
        problem(api.endorse(id, key, 9, FIRST), 412, "POLICY_CHANGED");
        problem(api.endorse(id, key, 0, FIRST.on("2027-12-23")), 422, "EFFECTIVE_DATE_OUT_OF_RANGE");
        problem(api.endorse(id, key, 0, FIRST.withValue("300000.00")), 422, "INSURED_VALUE_UNCHANGED");
        problem(api.endorse(id, key, 0, FIRST.withValue("5000.00")), 422, "INSURED_VALUE_OUT_OF_RANGE");

        HttpResponse<String> response = api.endorse(id, key, 0, FIRST);
        assertThat(endorsed(response).path("versions").size()).isEqualTo(2);
        assertThat(isReplayed(response)).isFalse();
    }

    @Test
    void R03_AC8_an_expired_policy_cannot_change() {
        String id = id(policyP("Expired Shop"));

        clock.set("2027-12-22T23:00:00Z");

        for (Change change : List.of(FIRST.on("2027-12-23"), FIRST.on("2027-12-22"), FIRST.on(TODAY),
                FIRST.withValue("300000.00"), FIRST.withValue("5000.00"))) {
            assertRejected(id, () -> api.endorse(id, 0, change), 422, "POLICY_EXPIRED");
        }

        clock.set("2027-12-22T22:59:59Z");
        assertMovement(endorsed(api.endorse(id, 0, FIRST.on("2027-12-22"))), 2, "2.07", "2027-12-22");
    }

    @Test
    void R03_AC8_an_unknown_policy_is_not_found() {
        Map<String, String> totals = DATABASE.totals();

        problem(api.endorse(UUID.randomUUID().toString(), 0, FIRST), 404, "POLICY_NOT_FOUND");

        assertThat(DATABASE.totals()).isEqualTo(totals);
    }

    /** One request with everything wrong. Each step corrects what the step before was rejected for. */
    @Test
    void R03_AC8_the_first_rule_that_is_broken_is_the_answer() throws SQLException {
        String id = id(policyP("Everything Wrong Shop"));
        String usedKey = newKey();
        endorsed(api.endorse(id, usedKey, 0, FIRST));
        String unknown = UUID.randomUUID().toString();
        // Before today, before the latest change, and the same value.
        Change wrong = FIRST.on("2026-12-22");
        clock.set("2027-12-23T09:00:00Z");
        cancelFrom(id, "'2026-12-23'");

        problem(api.endorse(unknown, null, null, "{}"), 400, "IDEMPOTENCY_KEY_REQUIRED");
        problem(api.endorse(unknown, usedKey, null, "{}"), 428, "IF_MATCH_REQUIRED");
        problem(api.endorse(unknown, usedKey, "\"0\"", "{}"), 400, "VALIDATION_FAILED");
        problem(api.endorse(unknown, usedKey, 0, wrong), 404, "POLICY_NOT_FOUND");
        assertRejected(id, () -> api.endorse(id, usedKey, 0, wrong), 422, "IDEMPOTENCY_KEY_REUSED");
        assertRejected(id, () -> api.endorse(id, 0, wrong), 412, "POLICY_CHANGED");
        assertRejected(id, () -> api.endorse(id, 1, wrong), 422, "POLICY_CANCELLED");
        cancelFrom(id, "null");
        assertRejected(id, () -> api.endorse(id, 1, wrong), 422, "POLICY_EXPIRED");
        clock.set(PolicyClock.START);
        assertRejected(id, () -> api.endorse(id, 1, wrong), 422, "EFFECTIVE_DATE_OUT_OF_RANGE");
        assertRejected(id, () -> api.endorse(id, 1, wrong.withValue("5000.00")), 422, "EFFECTIVE_DATE_OUT_OF_RANGE");
        assertRejected(id, () -> api.endorse(id, 1, wrong.on("2027-06-23")), 422, "CHANGE_BEFORE_LATEST");
        assertRejected(id, () -> api.endorse(id, 1, wrong.on("2027-06-23").withValue("5000.00")), 422, "CHANGE_BEFORE_LATEST");
        assertRejected(id, () -> api.endorse(id, 1, wrong.on("2027-06-24")), 422, "INSURED_VALUE_UNCHANGED");
        assertRejected(
                id, () -> api.endorse(id, 1, wrong.on("2027-06-24").withValue("5000.00")), 422, "INSURED_VALUE_OUT_OF_RANGE");
    }

    // Helpers

    /** Policy P of the story, with its own quote. */
    private JsonNode policyP(String name) {
        return policies.issued(policies.retailQuote(name, TODAY));
    }

    /** Policy P after R03_AC1: revision 1, 600,000.00 from 2027-06-24. */
    private String endorsedP(String name) {
        String id = id(policyP(name));
        endorsed(api.endorse(id, 0, FIRST));
        return id;
    }

    /** Nothing can cancel a policy until S04. */
    private static void cancelFrom(String id, String date) throws SQLException {
        DATABASE.execute("update policy set cancelled_from = " + date + " where id = ?::uuid", id);
    }

    private static ObjectNode fields() {
        return (ObjectNode) JSON.readTree(FIRST.json());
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
                id, () -> api.endorse(id, newKey(), "\"0\"", JSON.writeValueAsString(fields)), 400, "VALIDATION_FAILED");
        assertThat(fieldsAndCodes(problem)).containsExactlyInAnyOrder(fieldsAndCodes);
    }

    private void assertDateRejected(String id, String date, String min, String max) {
        JsonNode problem = assertRejected(id, () -> api.endorse(id, 0, FIRST.on(date)), 422, "EFFECTIVE_DATE_OUT_OF_RANGE");
        assertThat(problem.get("params")).isEqualTo(JSON.valueToTree(Map.of("min", min, "max", max)));
        assertThat(fieldsAndCodes(problem)).containsExactly("effectiveDate OUT_OF_RANGE");
    }

    private void assertUnchanged(String id, int revision, String value) {
        JsonNode problem = assertRejected(
                id, () -> api.endorse(id, revision, FIRST.withValue(value)), 422, "INSURED_VALUE_UNCHANGED");
        assertThat(fieldsAndCodes(problem)).containsExactly("insuredValue INVALID_VALUE");
    }

    /** The answer is what opening the policy gives now, and nothing was stored. */
    private JsonNode assertReplayed(String id, HttpResponse<String> response, int revision) {
        JsonNode policy = endorsed(response);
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

    private static void assertVersion(JsonNode policy, int number, String value, String premium, String from) {
        assertThat(policy.path("versions").size()).isEqualTo(number);
        JsonNode version = policy.path("versions").path(number - 1);
        assertThat(version.path("number").asInt()).isEqualTo(number);
        assertThat(version.path("insuredValue").asString()).isEqualTo(value);
        assertThat(version.path("annualPremium").asString()).isEqualTo(premium);
        assertThat(version.path("effectiveFrom").asString()).isEqualTo(from);
    }

    private static void assertMovement(JsonNode policy, int number, String amount, String date) {
        assertThat(policy.path("movements").size()).isEqualTo(number);
        JsonNode movement = policy.path("movements").path(number - 1);
        assertThat(movement.path("type").asString()).isEqualTo("ENDORSEMENT");
        assertThat(movement.path("amount").asString()).isEqualTo(amount);
        assertThat(movement.path("effectiveDate").asString()).isEqualTo(date);
    }

    /** Only this version is in force. */
    private static void assertInForce(JsonNode policy, String premium, int number) {
        assertThat(policy.path("premiumInForce").asString()).isEqualTo(premium);
        assertThat(policy.path("versions").valueStream()
                .filter(version -> version.required("state").asString().equals("IN_FORCE"))
                .map(version -> version.path("number").asInt()).toList()).containsExactly(number);
    }

    /** Version or movement 1 as it is in the database. PostgreSQL changes xmin when something writes the row again. */
    private static List<Map<String, String>> firstRow(String table, String policyId) {
        return DATABASE.query("select *, xmin::text as written_by from " + table + " where number = 1 and policy_id = ?::uuid",
                policyId);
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
