package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.PolicyClient.JSON;
import static com.northgate.acceptance.policy.PolicyClient.body;
import static com.northgate.acceptance.policy.PolicyClient.issued;
import static com.northgate.acceptance.policy.PolicyClient.newKey;
import static com.northgate.acceptance.policy.PolicyClient.problem;
import static java.time.Duration.ofSeconds;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Tokens;
import com.northgate.app.NorthgateApplication;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.function.Supplier;
import javax.sql.DataSource;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;

/** One running API with its delivered limits and a database of its own. The locks belong to connections of the test. */
@SpringBootTest(
        classes = {NorthgateApplication.class, PausingClock.Replacement.class},
        webEnvironment = WebEnvironment.RANDOM_PORT)
class WaitLimitsAcceptanceTest {
    private static final String TODAY = "2026-12-23";
    private static final PolicyDatabase DATABASE = new PolicyDatabase();
    private static final HttpClient HTTP = HttpClient.newHttpClient();

    @LocalServerPort
    int port;

    @Autowired
    PausingClock clock;

    @Autowired
    DataSource connections;

    private PolicyClient api;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        DATABASE.properties().forEach((name, value) -> registry.add(name, () -> value));
    }

    @BeforeEach
    void start() {
        api = new PolicyClient(port);
    }

    @AfterEach
    void resumeClock() {
        clock.resume();
    }

    private record Answer(HttpResponse<String> response, Duration time) {}

    // S13_AC2

    @Test
    void S13_AC2_an_endorsement_waits_three_seconds_for_the_lock_of_its_policy() throws Exception {
        JsonNode policy = policy("Locked Policy Shop");
        String id = id(policy);
        String key = newKey();

        Answer rejected;
        try (RowLock _ = RowLock.ofPolicy(DATABASE, id)) {
            rejected = timed(() -> endorseLater(id, key, "New stock")).join();
            assertThat(totalsOf(policy)).isEqualTo("1 1 1 1");
        }

        problem(rejected.response(), 409, "CONCURRENT_CHANGE");
        assertThat(rejected.time()).isBetween(ofSeconds(3), ofSeconds(5));
        assertThat(api.openPolicy(id)).isEqualTo(policy);
        assertEndorsed(id, endorseLater(id, key, "New stock").join());
        assertThat(totalsOf(policy)).isEqualTo("1 2 2 2");
    }

    private static CompletableFuture<Answer> timed(Supplier<CompletableFuture<HttpResponse<String>>> request) {
        long start = System.nanoTime();
        return request.get().thenApply(response -> new Answer(response, Duration.ofNanos(System.nanoTime() - start)));
    }

    /** Retail, 300,000.00, premium 630.00. */
    private JsonNode policy(String name) {
        return api.issued(api.retailQuote(name, TODAY));
    }

    /** Changes revision 0 to 600,000.00 from 24 June 2027, as in S03. */
    private CompletableFuture<HttpResponse<String>> endorseLater(String policyId, String key, String reason) {
        return send(request("/api/v1/policies/" + policyId + "/endorsements")
                .header("Content-Type", "application/json")
                .header("Idempotency-Key", key)
                .header("If-Match", "\"0\"")
                .POST(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(Map.of(
                        "insuredValue", "600000.00", "effectiveDate", "2027-06-24", "reason", reason)))));
    }

    private HttpRequest.Builder request(String path) {
        return Tokens.asAgentA(HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))).timeout(ofSeconds(20));
    }

    private static CompletableFuture<HttpResponse<String>> send(HttpRequest.Builder request) {
        return HTTP.sendAsync(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    private void assertEndorsed(String policyId, HttpResponse<String> response) {
        assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
        assertNotReplayed(response);
        assertThat(response.headers().allValues("ETag")).containsExactly("\"1\"");
        JsonNode policy = body(response);
        assertThat(policy.path("versions").size()).isEqualTo(2);
        assertThat(policy.path("versions").path(1).path("annualPremium").asString()).isEqualTo("1386.00");
        assertThat(policy.path("movements").size()).isEqualTo(2);
        assertThat(policy.path("movements").path(1).path("amount").asString()).isEqualTo("376.96");
        assertThat(api.openPolicy(policyId)).isEqualTo(policy);
    }

    private static void assertNotReplayed(HttpResponse<String> response) {
        assertThat(response.headers().allValues("Idempotency-Replayed")).isEmpty();
    }

    /** The policies, versions, movements and keys of the policy, for example {@code 1 1 1 1}. */
    private static String totalsOf(JsonNode policy) {
        return DATABASE.totalsOf(policy.path("quoteId").asString());
    }

    private static String id(JsonNode policy) {
        return policy.path("id").asString();
    }
}
