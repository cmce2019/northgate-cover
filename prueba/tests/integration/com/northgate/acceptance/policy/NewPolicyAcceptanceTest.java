package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.PolicyClient.JSON;
import static com.northgate.acceptance.policy.PolicyClient.issued;
import static com.northgate.acceptance.policy.PolicyClient.newKey;
import static com.northgate.acceptance.policy.PolicyClient.problem;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Tokens;
import com.northgate.app.NorthgateApplication;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;

/** What is answered and stored when a policy is made (S60). Two agents, one API, only HTTP and SQL. */
@SpringBootTest(
        classes = {NorthgateApplication.class, PolicyClock.Replacement.class},
        webEnvironment = WebEnvironment.RANDOM_PORT)
class NewPolicyAcceptanceTest {

    private static final PolicyDatabase DATABASE = new PolicyDatabase();

    @LocalServerPort
    int port;

    @Autowired
    PolicyClock clock;

    private PolicyClient agentA;
    private PolicyClient agentB;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        DATABASE.properties().forEach((name, value) -> registry.add(name, () -> value));
    }

    @BeforeEach
    void start() {
        clock.set(PolicyClock.START);
        agentA = new PolicyClient(port, Tokens.bearer("agent-a", "Agent A"));
        agentB = new PolicyClient(port, Tokens.bearer("agent-b", "Agent B"));
    }

    /** Each agent issues the quote of the other one, so the author of the quote is not the author of the policy. */
    @Test
    void S60_AC2_each_quote_names_its_own_policy_and_the_movement_has_the_agent_who_issued_it() {
        String shop = agentA.retailQuote("Factory Shop", "2026-12-23");
        String workshop = agentB.quote("Factory Workshop", "WORKSHOP", "400000.00", "2027-01-10");
        String keyOfB = newKey();
        String keyOfA = newKey();

        JsonNode first = issued(agentB.issue(shop, keyOfB));
        JsonNode second = issued(agentA.issue(workshop, keyOfA));

        // Compared only now: the second policy must not change what belongs to the first.
        assertThat(first.path("id").asString()).isNotEqualTo(second.path("id").asString());
        assertThat(first.path("number").asString()).isNotEqualTo(second.path("number").asString());
        // 300,000 x 2.10 / 1000, and 400,000 x 4.50 / 1000
        assertMade(first, shop, "agent-b", "Agent B", keyOfB, "2026-12-23", "630.00");
        assertMade(second, workshop, "agent-a", "Agent A", keyOfA, "2027-01-10", "1800.00");
    }

    @Test
    void S60_AC2_a_refused_quote_leaves_no_policy_no_movement_and_no_key() {
        // A restaurant above 500,000.00 waits for its review.
        String waiting = agentA.quote("Factory Bar", "RESTAURANT", "600000.00", "2026-12-23");
        String ready = agentA.retailQuote("Ready Shop", "2026-12-23");
        Map<String, String> before = DATABASE.totals();

        problem(agentA.issue(waiting, newKey()), 422, "QUOTE_REVIEW_PENDING");

        assertThat(DATABASE.totals()).isEqualTo(before);
        assertThat(agentA.openQuote(waiting).has("policy")).isFalse();

        issued(agentA.issue(ready, newKey()));

        assertThat(DATABASE.totals()).isEqualTo(Map.of(
                "policies", oneMore(before, "policies"), "versions", oneMore(before, "versions"),
                "movements", oneMore(before, "movements"), "keys", oneMore(before, "keys")));
        assertThat(DATABASE.totalsOf(ready)).isEqualTo("1 1 1 1");
    }

    private void assertMade(JsonNode policy, String quote, String agentId, String agentName, String key, String start, String premium) {
        String id = policy.path("id").asString();
        String number = policy.path("number").asString();
        assertThat(number).matches("NC-\\d{6,}");
        assertThat(policy.path("quoteId").asString()).isEqualTo(quote);
        assertThat(policy.path("movements").size()).isEqualTo(1);
        JsonNode movement = policy.path("movements").path(0);
        String movementId = movement.path("id").asString();
        assertThat(movement).isEqualTo(JSON.readTree("""
                {"id": "%s", "type": "ISSUE", "effectiveDate": "%s", "amount": "%s", "reason": "Issued from quote %s",
                 "recordedBy": {"id": "%s", "name": "%s"}, "recordedAt": "2026-12-23T09:15:30.123456Z"}
                """.formatted(movementId, start, premium, quote, agentId, agentName)));
        assertThat(agentA.openPolicy(id)).isEqualTo(policy);
        JsonNode opened = agentA.openQuote(quote);
        assertThat(opened.path("status").asString()).isEqualTo("ISSUED");
        assertThat(opened.path("policy")).isEqualTo(JSON.readTree("{\"id\": \"%s\", \"number\": \"%s\"}".formatted(id, number)));

        assertThat(DATABASE.query("""
                select id, number, created_at at time zone 'UTC' as created from policy where quote_id = ?::uuid
                """, quote)).isEqualTo(List.of(Map.of("id", id, "number", number, "created", "2026-12-23 09:15:30.123456")));
        assertThat(DATABASE.query("select policy_id, policy_number from quote where id = ?::uuid", quote))
                .isEqualTo(List.of(Map.of("policy_id", id, "policy_number", number)));
        assertThat(DATABASE.query("""
                select id, type, amount, recorded_by_id, recorded_by_name, recorded_at at time zone 'UTC' as recorded
                from premium_movement where policy_id = ?::uuid
                """, id)).isEqualTo(List.of(Map.of("id", movementId, "type", "ISSUE", "amount", premium, "recorded_by_id", agentId,
                        "recorded_by_name", agentName, "recorded", "2026-12-23 09:15:30.123456")));
        assertThat(DATABASE.query("select agent_id, idempotency_key from idempotency_record where policy_id = ?::uuid", id))
                .isEqualTo(List.of(Map.of("agent_id", agentId, "idempotency_key", key)));
    }

    private static String oneMore(Map<String, String> totals, String name) {
        return String.valueOf(Long.parseLong(totals.get(name)) + 1);
    }
}
