package com.northgate.acceptance.policy;

import static com.northgate.acceptance.RawApi.JSON;
import static com.northgate.acceptance.RawApi.ok;
import static com.northgate.acceptance.RawApi.problem;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.RawApi;
import com.northgate.acceptance.Tokens;
import com.northgate.app.NorthgateApplication;
import java.sql.SQLException;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;

/** Quotes and policies of the configured agent, written with SQL as the application stored them before the login (A28). */
@SpringBootTest(
        classes = {NorthgateApplication.class, PolicyClock.Replacement.class},
        webEnvironment = WebEnvironment.RANDOM_PORT)
class RowsBeforeTheLoginAcceptanceTest {

    private static final String ALBA_ID = "5f0c6a52-0d1e-4c57-9a37-6d1c1b0a0001";
    private static final String BRUNO_ID = "5f0c6a52-0d1e-4c57-9a37-6d1c1b0a0002";
    private static final String ALBA = Tokens.bearer(ALBA_ID, "Alba Marsh");
    private static final String BRUNO = Tokens.bearer(BRUNO_ID, "Bruno Field");
    private static final JsonNode BEFORE = JSON.readTree("{\"id\": \"agent-a\", \"name\": \"Agent A\"}");
    private static final PolicyDatabase DATABASE = new PolicyDatabase();

    @LocalServerPort
    int port;

    private RawApi api;

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        DATABASE.properties().forEach((name, value) -> registry.add(name, () -> value));
    }

    @BeforeEach
    void start() {
        api = new RawApi(port);
    }

    @ParameterizedTest
    @CsvSource({ALBA_ID + ", Alba Marsh", BRUNO_ID + ", Bruno Field"})
    void E04_AC9_both_agents_can_review_a_quote_of_the_configured_agent(String id, String name) throws SQLException {
        String quote = waitingQuote();
        String bearer = Tokens.bearer(id, name);
        assertThat(ok(api.get("/api/v1/quotes/" + quote, "Authorization", bearer), 200).path("createdBy")).isEqualTo(BEFORE);

        JsonNode reviewed = ok(api.send("POST", "/api/v1/quotes/" + quote + "/review",
                "{\"decision\": \"APPROVED\", \"comment\": \"Seen on site\"}", "Authorization", bearer), 200);

        assertThat(reviewed.path("status").asString()).isEqualTo("READY");
        assertThat(reviewed.path("createdBy")).isEqualTo(BEFORE);
        assertThat(reviewed.at("/review/reviewedBy")).isEqualTo(JSON.valueToTree(Map.of("id", id, "name", name)));
    }

    @Test
    void E04_AC9_a_policy_from_before_can_be_endorsed_and_cancelled_and_keeps_its_author() throws SQLException {
        String policy = policy();
        List<Map<String, String>> before = movements(policy);
        String path = "/api/v1/policies/" + policy;
        assertThat(ok(api.get(path, "Authorization", ALBA), 200).at("/movements/0/recordedBy")).isEqualTo(BEFORE);

        ok(api.send("POST", path + "/endorsements",
                "{\"insuredValue\": \"600000.00\", \"effectiveDate\": \"2027-06-24\", \"reason\": \"New stock\"}",
                "Authorization", ALBA, "Idempotency-Key", UUID.randomUUID().toString(), "If-Match", "\"0\""), 200);
        JsonNode cancelled = ok(api.send("POST", path + "/cancellation",
                "{\"effectiveDate\": \"2027-09-14\", \"reason\": \"Shop closed\"}",
                "Authorization", BRUNO, "Idempotency-Key", UUID.randomUUID().toString(), "If-Match", "\"1\""), 200);

        assertThat(cancelled.path("status").asString()).isEqualTo("CANCELLED");
        assertThat(cancelled.path("movements").valueStream().map(movement -> movement.at("/recordedBy/name").asString()))
                .containsExactly("Agent A", "Alba Marsh", "Bruno Field");
        // The row from before is the same in every column.
        assertThat(movements(policy).getFirst()).isEqualTo(before.getFirst());
        assertThat(DATABASE.query("select q.created_by_id from quote q join policy p on p.quote_id = q.id where p.id = ?::uuid", policy))
                .isEqualTo(List.of(Map.of("created_by_id", "agent-a")));
        problem(api.get(path), 401, "UNAUTHENTICATED");
    }

    private static List<Map<String, String>> movements(String policy) {
        return DATABASE.query("select * from premium_movement where policy_id = ?::uuid order by number", policy);
    }

    /** A Restaurant with 600,000.00 that waits for a review. Returns its ID. */
    private static String waitingQuote() throws SQLException {
        String quote = UUID.randomUUID().toString();
        DATABASE.execute("""
                insert into quote (id, business_name, business_type, insured_value, annual_premium, loading_threshold,
                    minimum_premium, rate_per_thousand, loading_factor, loading_applied, minimum_applied, start_date,
                    valid_until, created_by_id, created_by_name, created_at, version, review_status)
                values (?::uuid, 'Bar From Before', 'RESTAURANT', 600000, 2244, 500000, 150, 3.40, 1.10, true, false, '2027-02-01',
                    '2027-01-22', 'agent-a', 'Agent A', '2026-12-23 09:00:00+00', 0, 'PENDING')
                """, quote);
        DATABASE.execute("""
                insert into quote_review_reason (id, quote_id, code, threshold)
                values (gen_random_uuid(), ?::uuid, 'HIGH_RISK_BUSINESS', 500000)
                """, quote);
        return quote;
    }

    /** Policy P of the stories: Retail, 300,000.00, premium 630.00, from 23 December 2026. Returns its ID. */
    private static String policy() throws SQLException {
        String quote = UUID.randomUUID().toString();
        String policy = UUID.randomUUID().toString();
        DATABASE.execute("""
                insert into quote (id, business_name, business_type, insured_value, annual_premium, loading_threshold,
                    minimum_premium, rate_per_thousand, loading_factor, loading_applied, minimum_applied, start_date,
                    valid_until, created_by_id, created_by_name, created_at, version, policy_id, policy_number, review_status)
                values (?::uuid, 'Shop From Before', 'RETAIL_SHOP', 300000, 630, 500000, 150, 2.10, 1.10, false, false, '2026-12-23',
                    '2027-01-22', 'agent-a', 'Agent A', '2026-12-23 09:00:00+00', 1, ?::uuid, 'NC-900001', 'NOT_REQUIRED')
                """, quote, policy);
        DATABASE.execute("""
                insert into policy (id, number, quote_id, business_name, business_type, term_start, term_end, created_at, version)
                values (?::uuid, 'NC-900001', ?::uuid, 'Shop From Before', 'RETAIL_SHOP', '2026-12-23', '2027-12-22',
                    '2026-12-23 09:00:00+00', 0)
                """, policy, quote);
        DATABASE.execute("""
                insert into policy_version (id, policy_id, number, insured_value, annual_premium, loading_threshold,
                    minimum_premium, rate_per_thousand, loading_factor, loading_applied, minimum_applied, effective_from)
                values (gen_random_uuid(), ?::uuid, 1, 300000, 630, 500000, 150, 2.10, 1.10, false, false, '2026-12-23')
                """, policy);
        DATABASE.execute("""
                insert into premium_movement (id, policy_id, number, type, effective_date, amount, reason, recorded_by_id,
                    recorded_by_name, recorded_at)
                values (gen_random_uuid(), ?::uuid, 1, 'ISSUE', '2026-12-23', 630, 'Issued', 'agent-a', 'Agent A',
                    '2026-12-23 09:00:00+00')
                """, policy);
        return policy;
    }
}
