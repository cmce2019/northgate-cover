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

import com.northgate.app.NorthgateApplication;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.Map;
import java.util.function.Supplier;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;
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

    @Test
    void R03_AC4_a_change_names_its_key_and_revision_and_only_the_first_of_two_is_saved() throws Exception {
        String id = id(policyP("Race Shop"));
        problem(api.endorse(id, null, "\"0\"", FIRST.json()), 400, "IDEMPOTENCY_KEY_REQUIRED");
        problem(api.endorse(id, newKey(), null, FIRST.json()), 428, "IF_MATCH_REQUIRED");

        List<HttpResponse<String>> answers = together(DATABASE, List.of(id), List.of(
                () -> api.endorseLater(id, newKey(), 0, FIRST),
                () -> api.endorseLater(id, newKey(), 0, FIRST.withValue("700000.00"))));

        HttpResponse<String> saved = withStatus(answers, 200);
        problem(withStatus(answers, 412), 412, "POLICY_CHANGED");
        assertThat(totalsOf(id)).isEqualTo("2 2 2");
        assertStored(id, body(saved), 1);
    }

    @Test
    void R03_AC7_all_wrong_fields_are_in_one_answer() {
        String id = id(policyP("Wrong Fields Shop"));

        assertInvalid(id, JSON.createObjectNode(), "effectiveDate REQUIRED", "insuredValue REQUIRED", "reason REQUIRED");
        assertInvalid(id, JSON.createObjectNode().put("insuredValue", "600,000").put("effectiveDate", "24/06/2027")
                .put("reason", "r".repeat(501)), "effectiveDate INVALID_VALUE", "insuredValue INVALID_FORMAT", "reason TOO_LONG");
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

    // Helpers

    /** Policy P of the story, with its own quote. */
    private JsonNode policyP(String name) {
        return policies.issued(policies.retailQuote(name, TODAY));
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

    /** The versions, movements and keys of one policy, for example {@code 1 1 1} after its issue. */
    private static String totalsOf(String policyId) {
        return DATABASE.query("""
                select concat_ws(' ', (select count(*) from policy_version where policy_id = p.id),
                    (select count(*) from premium_movement where policy_id = p.id),
                    (select count(*) from idempotency_record where policy_id = p.id)) as totals
                from policy p where id = ?::uuid
                """, policyId).getFirst().get("totals");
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
