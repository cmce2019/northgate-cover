package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.PolicyClient.JSON;
import static com.northgate.acceptance.policy.PolicyClient.body;
import static com.northgate.acceptance.policy.PolicyClient.issued;
import static com.northgate.acceptance.policy.PolicyClient.newKey;
import static com.northgate.acceptance.policy.PolicyClient.problem;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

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
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;

/** The running API with its delivered configuration, from 23 December 2026. Uses only HTTP and SQL. */
@SpringBootTest(
        classes = {NorthgateApplication.class, PolicyClock.Replacement.class},
        webEnvironment = WebEnvironment.RANDOM_PORT)
class IssuePolicyAcceptanceTest {
    private static final String TODAY = "2026-12-23";
    private static final PolicyDatabase DATABASE = new PolicyDatabase();

    @LocalServerPort
    int port;

    @Autowired
    PolicyClock clock;

    private PolicyClient api;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        DATABASE.properties().forEach((name, value) -> registry.add(name, () -> value));
    }

    @BeforeEach
    void start() {
        clock.set(PolicyClock.START);
        api = new PolicyClient(port);
    }

    // R02_AC1

    @Test
    void R02_AC1_issues_a_policy_with_its_version_and_movement() {
        String quote = api.retailQuote("First Shop", TODAY);

        HttpResponse<String> response = api.issue(quote, newKey());

        JsonNode policy = issued(response);
        String id = id(policy);
        assertThat(response.headers().firstValue("Content-Type").orElse("")).startsWith("application/json");
        assertThat(response.headers().allValues("Location")).containsExactly("/api/v1/policies/" + id);
        assertThat(response.headers().allValues("ETag")).containsExactly("\"0\"");
        assertThat(response.headers().allValues("Idempotency-Replayed")).isEmpty();
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(UUID.fromString(id)).hasToString(id);
        assertThat(policy.path("number").asString()).matches("NC-\\d{6,}");
        JsonNode movement = policy.path("movements").path(0);
        String movementId = movement.path("id").asString();
        assertThat(UUID.fromString(movementId)).hasToString(movementId);
        assertThat(movement.path("recordedAt").asString()).endsWith("Z");
        assertThat(Instant.parse(movement.path("recordedAt").asString()))
                .isEqualTo(Instant.parse("2026-12-23T09:15:30.123456Z"));
        // The whole body, so `cancelledFrom` is absent and not null.
        assertThat(policy).isEqualTo(JSON.readTree("""
                {"id": "%s", "number": "%s", "quoteId": "%s", "businessName": "First Shop", "businessType": "RETAIL_SHOP",
                 "status": "ACTIVE", "termStart": "2026-12-23", "termEnd": "2027-12-22", "premiumInForce": "630.00",
                 "versions": [{"number": 1, "insuredValue": "300000.00", "annualPremium": "630.00",
                   "effectiveFrom": "2026-12-23", "state": "IN_FORCE",
                   "rating": {"ratePerThousand": "2.10", "loadingThreshold": "500000.00", "loadingFactor": "1.10",
                     "minimumPremium": "150.00", "loadingApplied": false, "minimumApplied": false}}],
                 "movements": [{"id": "%s", "type": "ISSUE", "effectiveDate": "2026-12-23", "amount": "630.00",
                   "reason": "Issued from quote %s", "recordedBy": {"id": "agent-a", "name": "Agent A"},
                   "recordedAt": "%s"}]}
                """.formatted(id, policy.path("number").asString(), quote, movementId, quote,
                movement.path("recordedAt").asString())));
    }

    @Test
    void R02_AC3_two_simultaneous_requests_with_different_keys_create_one_policy() throws Exception {
        String quote = api.retailQuote("Race Shop", TODAY);

        List<HttpResponse<String>> answers = DATABASE.together(List.of(quote),
                List.of(() -> api.issueLater(quote, newKey()), () -> api.issueLater(quote, newKey())));

        JsonNode policy = issued(withStatus(answers, 201));
        problem(withStatus(answers, 409), 409, "QUOTE_ALREADY_ISSUED");
        assertThat(DATABASE.totalsOf(quote)).isEqualTo("1 1 1 1");
        assertIssuedAs(api.openQuote(quote), policy);
        assertThat(api.openPolicy(id(policy))).isEqualTo(policy);
    }

    // R02_AC4

    @Test
    void R02_AC4_the_same_key_returns_the_same_policy_and_is_refused_for_another_quote() {
        String quote = api.retailQuote("Repeated Shop", TODAY);
        String key = newKey();
        HttpResponse<String> first = api.issue(quote, key);
        JsonNode policy = issued(first);

        assertReplayed(api.issue(quote, key), first);
        // The hash is of the values, not of the text.
        assertReplayed(api.issueWithBody("{ \"quoteId\" :\n  \"" + quote + "\" }", key), first);
        clock.set("2027-01-23T09:00:00Z");
        assertReplayed(api.issue(quote, key), first);

        assertThat(DATABASE.totalsOf(quote)).isEqualTo("1 1 1 1");
        assertThat(api.openPolicy(id(policy))).isEqualTo(policy);
        Map<String, String> stored = DATABASE.query(
                "select * from idempotency_record where idempotency_key = ?::uuid", key).getFirst();
        assertThat(stored).containsEntry("agent_id", "agent-a").containsEntry("operation", "ISSUE_POLICY")
                .containsEntry("policy_id", id(policy));
        assertThat(stored.get("request_hash")).matches("[0-9a-fA-F]{64}");

        clock.set(PolicyClock.START);
        String other = api.retailQuote("Other Shop", TODAY);
        String unknown = UUID.randomUUID().toString();

        assertRejected(other, () -> api.issue(other, key), 422, "IDEMPOTENCY_KEY_REUSED");
        assertRejected(unknown, () -> api.issue(unknown, key), 422, "IDEMPOTENCY_KEY_REUSED");

        api.issued(other);
    }

    @Test
    void R02_AC4_a_request_without_its_key_is_refused() {
        String quote = api.retailQuote("Headerless Shop", TODAY);

        assertRejected(quote, () -> api.issue(quote, null), 400, "IDEMPOTENCY_KEY_REQUIRED");
    }

    // NFR1_AC2

    /** Not by the owner of the tables, whom only the trigger stops, and not by the user of the application. */
    @ParameterizedTest
    @CsvSource({
        "update premium_movement set amount = 0.00, premium_movement",
        "update premium_movement set reason = reason, premium_movement",
        "delete from premium_movement, premium_movement",
        "truncate premium_movement, premium_movement",
        "truncate policy cascade, premium_movement",
        "set role northgate_app; update premium_movement set amount = 0.00, permission denied for table premium_movement",
        "set role northgate_app; delete from premium_movement, permission denied for table premium_movement",
        "set role northgate_app; update policy_version set insured_value = 1, permission denied for table policy_version"
    })
    void NFR1_AC2_a_movement_cannot_be_changed_or_deleted_with_sql(String change, String message) {
        String quote = api.retailQuote("Audited Shop", TODAY);
        JsonNode policy = api.issued(quote);
        Map<String, String> totals = DATABASE.totals();

        Throwable rejected = catchThrowable(() -> DATABASE.execute(change));

        assertThat(rejected).isInstanceOf(SQLException.class).hasMessageContaining(message);
        assertThat(DATABASE.totals()).isEqualTo(totals);
        assertThat(api.openPolicy(id(policy))).isEqualTo(policy);
    }

    // Helpers

    /** Nothing is stored and the quote does not change. */
    private static JsonNode assertRejected(
            String quoteId, Supplier<HttpResponse<String>> request, int status, String code) {
        Map<String, String> totals = DATABASE.totals();
        List<Map<String, String>> quote = quoteRow(quoteId);

        JsonNode problem = problem(request.get(), status, code);

        assertThat(DATABASE.totals()).isEqualTo(totals);
        assertThat(quoteRow(quoteId)).isEqualTo(quote);
        return problem;
    }

    private static List<Map<String, String>> quoteRow(String quoteId) {
        return DATABASE.query("select * from quote where id = ?::uuid", quoteId);
    }

    private static void assertReplayed(HttpResponse<String> response, HttpResponse<String> first) {
        assertThat(issued(response)).isEqualTo(body(first));
        assertThat(response.headers().allValues("Idempotency-Replayed")).containsExactly("true");
        for (String header : List.of("Location", "ETag")) {
            assertThat(response.headers().allValues(header)).hasSize(1).isEqualTo(first.headers().allValues(header));
        }
    }

    private static HttpResponse<String> withStatus(List<HttpResponse<String>> answers, int status) {
        List<HttpResponse<String>> found = answers.stream().filter(answer -> answer.statusCode() == status).toList();
        assertThat(found).as("answers with %s in %s", status, answers.stream().map(HttpResponse::body).toList()).hasSize(1);
        return found.getFirst();
    }

    private static void assertIssuedAs(JsonNode quote, JsonNode policy) {
        assertThat(quote.path("status").asString()).isEqualTo("ISSUED");
        assertThat(quote.path("policy")).isEqualTo(
                JSON.valueToTree(Map.of("id", id(policy), "number", policy.path("number").asString())));
    }

    private static String id(JsonNode policy) {
        return policy.path("id").asString();
    }
}
