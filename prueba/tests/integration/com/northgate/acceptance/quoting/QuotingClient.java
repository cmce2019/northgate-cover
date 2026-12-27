package com.northgate.acceptance.quoting;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Tokens;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Uses the API only over HTTP. */
final class QuotingClient {

    static final JsonMapper JSON = JsonMapper.builder().build();
    private static final HttpClient HTTP = HttpClient.newHttpClient();

    private final int port;
    private final String authorization;

    /** As the agent of the tests that need only one. */
    QuotingClient(int port) {
        this(port, Tokens.agentA());
    }

    /** @param authorization of {@link Tokens#bearer} */
    QuotingClient(int port, String authorization) {
        this.port = port;
        this.authorization = authorization;
    }

    /** A valid request. Tests change it. */
    static Map<String, Object> request(String name, String type, String insuredValue, String startDate) {
        Map<String, Object> request = new LinkedHashMap<>();
        request.put("businessName", name);
        request.put("businessType", type);
        request.put("insuredValue", insuredValue);
        request.put("startDate", startDate);
        return request;
    }

    HttpResponse<String> create(Map<String, Object> request) {
        return post("/api/v1/quotes", request);
    }

    HttpResponse<String> post(String path, Map<String, ?> body) {
        return send(to(path).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(body))));
    }

    JsonNode created(Map<String, Object> request) {
        HttpResponse<String> response = create(request);
        assertThat(response.statusCode()).as(response.body()).isEqualTo(201);
        return JSON.readTree(response.body());
    }

    HttpResponse<String> get(String path) {
        return send(to(path).GET());
    }

    JsonNode open(String id) {
        HttpResponse<String> response = get("/api/v1/quotes/" + id);
        assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
        return JSON.readTree(response.body());
    }

    static JsonNode problem(HttpResponse<String> response, int status, String code) {
        assertThat(response.statusCode()).as(response.body()).isEqualTo(status);
        assertThat(response.headers().firstValue("Content-Type").orElse("")).startsWith("application/problem+json");
        JsonNode problem = JSON.readTree(response.body());
        assertThat(problem.path("code").asString()).isEqualTo(code);
        return problem;
    }

    static List<String> fieldsAndCodes(JsonNode problem) {
        return problem.path("errors").valueStream()
                .map(error -> error.path("field").asString() + " " + error.path("code").asString())
                .toList();
    }

    private HttpRequest.Builder to(String path) {
        return HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)).timeout(Duration.ofSeconds(20))
                .header("Authorization", authorization);
    }

    private static HttpResponse<String> send(HttpRequest.Builder request) {
        try {
            return HTTP.send(request.build(), HttpResponse.BodyHandlers.ofString());
        } catch (IOException e) {
            throw new AssertionError("The API did not answer", e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new AssertionError("Interrupted", e);
        }
    }
}
