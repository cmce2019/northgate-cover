package com.northgate.acceptance.policy;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Tokens;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Uses the API only over HTTP. */
final class PolicyClient {

    static final JsonMapper JSON = JsonMapper.builder().build();
    private static final HttpClient HTTP = HttpClient.newHttpClient();

    private final int port;
    private final String authorization;

    /** As the agent of the tests that need only one. */
    PolicyClient(int port) {
        this(port, Tokens.agentA());
    }

    /** @param authorization of {@link Tokens#bearer} */
    PolicyClient(int port, String authorization) {
        this.port = port;
        this.authorization = authorization;
    }

    /** Creates a quote and returns its ID. */
    String quote(String name, String type, String insuredValue, String startDate) {
        HttpResponse<String> response = send(post("/api/v1/quotes", JSON.writeValueAsString(Map.of(
                "businessName", name, "businessType", type, "insuredValue", insuredValue, "startDate", startDate)))).join();
        assertThat(response.statusCode()).as(response.body()).isEqualTo(201);
        return body(response).path("id").asString();
    }

    /** Quote Q of the story: Retail, 300,000.00, premium 630.00. */
    String retailQuote(String name, String startDate) {
        return quote(name, "RETAIL_SHOP", "300000.00", startDate);
    }

    JsonNode openQuote(String id) {
        return opened("/api/v1/quotes/" + id);
    }

    JsonNode openPolicy(String id) {
        return opened("/api/v1/policies/" + id);
    }

    HttpResponse<String> get(String path) {
        return getLater(path).join();
    }

    CompletableFuture<HttpResponse<String>> getLater(String path) {
        return send(to(path).GET());
    }

    HttpResponse<String> issue(String quoteId, String key) {
        return issueLater(quoteId, key).join();
    }

    CompletableFuture<HttpResponse<String>> issueLater(String quoteId, String key) {
        return send(post("/api/v1/policies", JSON.writeValueAsString(Map.of("quoteId", quoteId)))
                .header("Idempotency-Key", key));
    }

    HttpResponse<String> issueWithBody(String body, String key) {
        return send(post("/api/v1/policies", body).header("Idempotency-Key", key)).join();
    }

    HttpResponse<String> issueWithoutKey(String body) {
        return send(post("/api/v1/policies", body)).join();
    }

    /** Issues with a new key and returns the policy. */
    JsonNode issued(String quoteId) {
        return issued(issue(quoteId, newKey()));
    }

    static JsonNode issued(HttpResponse<String> response) {
        assertThat(response.statusCode()).as(response.body()).isEqualTo(201);
        return body(response);
    }

    static String newKey() {
        return UUID.randomUUID().toString();
    }

    static JsonNode body(HttpResponse<String> response) {
        return JSON.readTree(response.body());
    }

    static JsonNode problem(HttpResponse<String> response, int status, String code) {
        assertThat(response.statusCode()).as(response.body()).isEqualTo(status);
        assertThat(response.headers().firstValue("Content-Type").orElse("")).startsWith("application/problem+json");
        JsonNode problem = body(response);
        assertThat(problem.path("code").asString()).isEqualTo(code);
        return problem;
    }

    static List<String> fieldsAndCodes(JsonNode problem) {
        return problem.path("errors").valueStream()
                .map(error -> error.path("field").asString() + " " + error.path("code").asString())
                .toList();
    }

    private JsonNode opened(String path) {
        HttpResponse<String> response = get(path);
        assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
        return body(response);
    }

    private HttpRequest.Builder post(String path, String body) {
        return to(path).header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(body));
    }

    private HttpRequest.Builder to(String path) {
        return HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)).timeout(Duration.ofSeconds(20))
                .header("Authorization", authorization);
    }

    private static CompletableFuture<HttpResponse<String>> send(HttpRequest.Builder request) {
        return HTTP.sendAsync(request.build(), HttpResponse.BodyHandlers.ofString());
    }
}
