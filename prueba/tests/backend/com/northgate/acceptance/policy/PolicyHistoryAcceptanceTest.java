package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.CancellationClient.Cancellation.CLOSED;
import static com.northgate.acceptance.policy.EndorsementClient.Change.FIRST;
import static com.northgate.acceptance.policy.EndorsementClient.endorsed;
import static com.northgate.acceptance.policy.PolicyClient.body;
import static com.northgate.acceptance.policy.PolicyClient.newKey;
import static com.northgate.acceptance.policy.PolicyClient.problem;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.app.NorthgateApplication;
import java.net.http.HttpResponse;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;

/** Opens policies on other days than the one they were issued, from 23 December 2026. Uses only HTTP. */
@SpringBootTest(
        classes = {NorthgateApplication.class, PolicyClock.Replacement.class},
        webEnvironment = WebEnvironment.RANDOM_PORT)
class PolicyHistoryAcceptanceTest {

    private static final ZoneId MADRID = ZoneId.of("Europe/Madrid");
    private static final PolicyDatabase DATABASE = new PolicyDatabase();

    @LocalServerPort
    int port;

    @Autowired
    PolicyClock clock;

    private PolicyClient policies;
    private EndorsementClient endorsements;
    private CancellationClient cancellations;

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
    }

    // R05_AC1

    @Test
    void R05_AC1_the_versions_and_the_movements_are_oldest_first() {
        String id = policyP2("History Shop");
        cancelled(cancellations.cancel(id, 1, CLOSED));

        JsonNode policy = policies.openPolicy(id);

        assertThat(texts(policy, "versions", "number", "effectiveFrom", "insuredValue", "annualPremium"))
                .containsExactly("1 2026-12-23 300000.00 630.00", "2 2027-06-24 600000.00 1386.00");
        assertThat(texts(policy, "movements", "type", "effectiveDate", "amount")).containsExactly(
                "ISSUE 2026-12-23 630.00", "ENDORSEMENT 2027-06-24 376.96", "CANCELLATION 2027-09-14 -379.73");
    }

    // R05_AC2

    @ParameterizedTest
    @CsvSource({"2026-12-23, 630.00, 1", "2027-06-23, 630.00, 1", "2027-06-24, 1386.00, 2", "2027-12-22, 1386.00, 2"})
    void R05_AC2_the_premium_in_force_is_the_one_of_the_version_valid_today(String today, String premium, int version) {
        String id = policyP2("Valid Today Shop");

        assertInForce(id, today, premium, version);
    }

    @Test
    void R05_AC2_a_reversed_version_is_never_in_force() {
        String id = policyP2("Reversed History Shop");
        JsonNode answer = cancelled(cancellations.cancel(id, 1, CLOSED.on("2027-06-06")));

        assertThat(texts(answer, "versions", "number", "reversed")).containsExactly("1 false", "2 true");
        assertInForce(id, "2026-12-23", "630.00", 1);
        assertInForce(id, "2027-06-05", "630.00", 1);
        assertNotInForce(id, "2027-06-06", "CANCELLED");
        assertNotInForce(id, "2027-06-24", "CANCELLED");
    }

    @Test
    void R05_AC2_a_version_from_the_day_of_the_cancellation_is_not_reversed_and_never_in_force() {
        String id = policyP2("Same Day History Shop");
        JsonNode answer = cancelled(cancellations.cancel(id, 1, CLOSED.on("2027-06-24")));

        assertThat(texts(answer, "versions", "number", "effectiveFrom", "reversed"))
                .containsExactly("1 2026-12-23 false", "2 2027-06-24 false");
        assertThat(answer.path("cancelledFrom").asString()).isEqualTo("2027-06-24");
        assertInForce(id, "2026-12-23", "630.00", 1);
        assertInForce(id, "2027-06-23", "630.00", 1);
        assertNotInForce(id, "2027-06-24", "CANCELLED");
    }

    // R05_AC3

    @Test
    void R05_AC3_before_the_term_the_policy_has_not_started() {
        String id = policyFrom("Not Started Shop", "2027-01-10");

        assertNotInForce(id, "2026-12-23", "NOT_STARTED");
        assertNotInForce(id, "2027-01-09", "NOT_STARTED");
        assertInForce(id, "2027-01-10", "630.00", 1);
    }

    @Test
    void R05_AC3_after_the_term_the_policy_has_ended() {
        String id = policyFrom("Ended Shop", "2026-12-23");

        assertInForce(id, "2027-12-22", "630.00", 1);
        assertNotInForce(id, "2027-12-23", "ENDED");
        assertNotInForce(id, "2028-06-01", "ENDED");
    }

    @Test
    void R05_AC3_from_its_date_the_cancellation_is_the_reason_also_after_the_term() {
        String id = policyP2("Cancelled History Shop");
        cancelled(cancellations.cancel(id, 1, CLOSED));

        assertInForce(id, "2026-12-23", "630.00", 1);
        assertInForce(id, "2027-09-13", "1386.00", 2);
        assertNotInForce(id, "2027-09-14", "CANCELLED");
        assertNotInForce(id, "2027-12-22", "CANCELLED");
        assertNotInForce(id, "2027-12-23", "CANCELLED");
    }

    @Test
    void R05_AC3_a_policy_cancelled_from_a_later_day_still_has_to_start() {
        String id = policyFrom("Cancelled Later Shop", "2027-01-10");
        cancelled(cancellations.cancel(id, 0, CLOSED.on("2027-02-01")));

        assertNotInForce(id, "2027-01-09", "NOT_STARTED");
        assertInForce(id, "2027-01-10", "630.00", 1);
        assertInForce(id, "2027-01-31", "630.00", 1);
        assertNotInForce(id, "2027-02-01", "CANCELLED");
    }

    @Test
    void R05_AC3_a_policy_cancelled_from_its_first_day_never_starts() {
        String id = policyFrom("Never Started Shop", "2027-01-10");
        cancelled(cancellations.cancel(id, 0, CLOSED.on("2027-01-10")));

        assertNotInForce(id, "2026-12-23", "CANCELLED");
        assertNotInForce(id, "2027-01-09", "CANCELLED");
        assertNotInForce(id, "2027-01-10", "CANCELLED");
    }

    @Test
    void R05_AC3_an_issue_an_endorsement_and_a_cancellation_answer_with_the_reason_too() {
        JsonNode issued = policies.issued(policies.retailQuote("Answers Shop", "2027-01-10"));
        String id = issued.path("id").asString();
        assertReason(issued, "NOT_STARTED");

        String endorseKey = newKey();
        assertReason(endorsed(endorsements.endorse(id, endorseKey, 0, FIRST.on("2027-01-10"))), "NOT_STARTED");
        assertReason(endorsed(endorsements.endorse(id, endorseKey, 0, FIRST.on("2027-01-10"))), "NOT_STARTED");

        clock.set("2027-01-10T09:00:00Z");
        String cancelKey = newKey();
        assertReason(cancelled(cancellations.cancel(id, cancelKey, 1, CLOSED.on("2027-01-10"))), "CANCELLED");
        assertReason(cancelled(cancellations.cancel(id, cancelKey, 1, CLOSED.on("2027-01-10"))), "CANCELLED");
    }

    @Test
    void R05_AC3_an_endorsement_and_a_cancellation_with_a_premium_in_force_answer_without_a_reason() {
        String id = policyFrom("Covered Answers Shop", "2026-12-23");

        assertPremium(endorsed(endorsements.endorse(id, 0, FIRST)), "630.00");
        assertPremium(cancelled(cancellations.cancel(id, 1, CLOSED)), "630.00");
    }

    // R05_AC4

    @Test
    void R05_AC4_an_unknown_policy_is_not_found() {
        problem(policies.get("/api/v1/policies/" + UUID.randomUUID()), 404, "POLICY_NOT_FOUND");
    }

    @Test
    void R05_AC4_an_id_that_is_not_a_uuid_is_not_valid() {
        problem(policies.get("/api/v1/policies/abc"), 400, "VALIDATION_FAILED");
    }

    // Helpers

    /** Retail, 300,000.00, premium 630.00. */
    private String policyFrom(String name, String startDate) {
        return policies.issued(policies.retailQuote(name, startDate)).path("id").asString();
    }

    /** From today, with 600,000.00 and premium 1,386.00 from 2027-06-24: revision 1. */
    private String policyP2(String name) {
        String id = policyFrom(name, "2026-12-23");
        endorsed(endorsements.endorse(id, 0, FIRST));
        return id;
    }

    private static JsonNode cancelled(HttpResponse<String> response) {
        assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
        return body(response);
    }

    private void assertInForce(String id, String today, String premium, int version) {
        for (Instant now : firstAndLastSecondOf(today)) {
            JsonNode policy = openedAt(id, now);
            assertPremium(policy, premium);
            assertThat(versionsInForce(policy)).as("at %s", now).containsExactly(version);
        }
    }

    private void assertNotInForce(String id, String today, String reason) {
        for (Instant now : firstAndLastSecondOf(today)) {
            JsonNode policy = openedAt(id, now);
            assertReason(policy, reason);
            assertThat(versionsInForce(policy)).as("at %s", now).isEmpty();
        }
    }

    private JsonNode openedAt(String id, Instant now) {
        clock.set(now.toString());
        return policies.openPolicy(id);
    }

    /** Of the day in Madrid. */
    private static List<Instant> firstAndLastSecondOf(String day) {
        LocalDate date = LocalDate.parse(day);
        return List.of(date.atStartOfDay(MADRID).toInstant(),
                date.plusDays(1).atStartOfDay(MADRID).toInstant().minusSeconds(1));
    }

    /** The reason is absent, not null. */
    private static void assertPremium(JsonNode policy, String premium) {
        assertThat(policy.path("premiumInForce").asString()).isEqualTo(premium);
        assertThat(policy.has("noPremiumReason")).as("noPremiumReason in %s", policy).isFalse();
    }

    private static void assertReason(JsonNode policy, String reason) {
        assertThat(policy.has("premiumInForce")).as("premiumInForce is always present").isTrue();
        assertThat(policy.path("premiumInForce").isNull()).as("no premium in %s", policy).isTrue();
        assertThat(policy.has("noPremiumReason")).as("noPremiumReason in %s", policy).isTrue();
        assertThat(policy.path("noPremiumReason").asString()).isEqualTo(reason);
    }

    private static List<Integer> versionsInForce(JsonNode policy) {
        return policy.path("versions").valueStream().filter(version -> version.path("inForceToday").asBoolean())
                .map(version -> version.path("number").asInt()).toList();
    }

    /** One text for each item, with the values of these fields. */
    private static List<String> texts(JsonNode policy, String items, String... fields) {
        return policy.path(items).valueStream()
                .map(item -> String.join(" ", List.of(fields).stream().map(field -> item.path(field).asString()).toList()))
                .toList();
    }
}
