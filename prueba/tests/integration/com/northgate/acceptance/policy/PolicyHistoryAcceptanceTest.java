package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.CancellationClient.Cancellation.CLOSED;
import static com.northgate.acceptance.policy.EndorsementClient.Change.FIRST;
import static com.northgate.acceptance.policy.EndorsementClient.endorsed;
import static com.northgate.acceptance.policy.PolicyClient.body;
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

    // R05_AC4

    @Test
    void R05_AC4_an_unknown_policy_is_not_found() {
        problem(policies.get("/api/v1/policies/" + UUID.randomUUID()), 404, "POLICY_NOT_FOUND");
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

    private static List<Integer> versionsInForce(JsonNode policy) {
        return policy.path("versions").valueStream()
                .filter(version -> version.required("state").asString().equals("IN_FORCE"))
                .map(version -> version.path("number").asInt()).toList();
    }

    /** One text for each item, with the values of these fields. */
    private static List<String> texts(JsonNode policy, String items, String... fields) {
        return policy.path(items).valueStream()
                .map(item -> String.join(" ", List.of(fields).stream().map(field -> item.path(field).asString()).toList()))
                .toList();
    }
}
