package com.northgate.acceptance.review;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Tokens;
import com.northgate.app.NorthgateApplication;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The whole API on a random port, used by one agent over HTTP. Several can use the same database. */
final class ReviewApi implements AutoCloseable {

    /** In Madrid it is 10:15 on 23 December. */
    static final String START = "2026-12-23T09:15:30.123456789Z";

    static final JsonMapper JSON = JsonMapper.builder().build();
    private static final HttpClient HTTP = HttpClient.newHttpClient();

    private final ConfigurableApplicationContext context;
    private final int port;
    private final String authorization;

    private ReviewApi(ConfigurableApplicationContext context, String authorization) {
        this.context = context;
        this.authorization = authorization;
        this.port = context.getEnvironment().getProperty("local.server.port", Integer.class);
    }

    static ReviewApi start(ReviewDatabase database, String agentId, String agentName, String... extra) {
        return start(application(), database, agentId, agentName, extra);
    }

    static ReviewApi start(
            SpringApplicationBuilder application, ReviewDatabase database, String agentId, String agentName, String... extra) {
        List<String> arguments = new ArrayList<>(List.of("--server.port=0"));
        database.properties().forEach((name, value) -> arguments.add("--" + name + "=" + value));
        arguments.addAll(List.of(extra));
        return new ReviewApi(application.run(arguments.toArray(String[]::new)), Tokens.bearer(agentId, agentName));
    }

    static SpringApplicationBuilder application() {
        return new SpringApplicationBuilder(NorthgateApplication.class, ReplacedClock.class);
    }

    void setTime(String instant) {
        context.getBean(MovedClock.class).now = Instant.parse(instant);
    }

    HttpResponse<String> create(String name, String type, String insuredValue, String startDate) {
        return send(post("/api/v1/quotes", Map.of("businessName", name, "businessType", type, "insuredValue",
                insuredValue, "startDate", startDate))).join();
    }

    JsonNode created(String name, String type, String insuredValue, String startDate) {
        HttpResponse<String> response = create(name, type, insuredValue, startDate);
        assertThat(response.statusCode()).as(response.body()).isEqualTo(201);
        return body(response);
    }

    /** Quote P of the story: it waits for a review, its last valid day is 22 January and it starts on 1 February. */
    String quoteP(String name) {
        return id(created(name, "RESTAURANT", "600000.00", "2027-02-01"));
    }

    JsonNode open(String quoteId) {
        return ok(get("/api/v1/quotes/" + quoteId));
    }

    String statusOf(String quoteId) {
        return open(quoteId).path("status").asString();
    }

    HttpResponse<String> get(String path) {
        return send(to(path).GET()).join();
    }

    HttpResponse<String> review(String quoteId, Map<String, ?> request) {
        return send(post("/api/v1/quotes/" + quoteId + "/review", request)).join();
    }

    HttpResponse<String> review(String quoteId, String decision, String comment) {
        return reviewLater(quoteId, decision, comment).join();
    }

    CompletableFuture<HttpResponse<String>> reviewLater(String quoteId, String decision, String comment) {
        return send(post("/api/v1/quotes/" + quoteId + "/review", Map.of("decision", decision, "comment", comment)));
    }

    /** Reviews and returns the quote. */
    JsonNode reviewed(String quoteId, String decision) {
        return ok(review(quoteId, decision, "Reviewed for a test"));
    }

    HttpResponse<String> issue(String quoteId, String key) {
        return send(post("/api/v1/policies", Map.of("quoteId", quoteId)).header("Idempotency-Key", key)).join();
    }

    HttpResponse<String> issue(String quoteId) {
        return issue(quoteId, newKey());
    }

    JsonNode issued(String quoteId) {
        HttpResponse<String> response = issue(quoteId);
        assertThat(response.statusCode()).as(response.body()).isEqualTo(201);
        return body(response);
    }

    static String newKey() {
        return UUID.randomUUID().toString();
    }

    static String id(JsonNode quote) {
        return quote.path("id").asString();
    }

    static JsonNode body(HttpResponse<String> response) {
        return JSON.readTree(response.body());
    }

    static JsonNode ok(HttpResponse<String> response) {
        assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
        return body(response);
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

    @Override
    public void close() {
        context.close();
    }

    private HttpRequest.Builder post(String path, Map<String, ?> body) {
        return to(path).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(new HashMap<>(body))));
    }

    private HttpRequest.Builder to(String path) {
        return HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)).timeout(Duration.ofSeconds(20))
                .header("Authorization", authorization);
    }

    private static CompletableFuture<HttpResponse<String>> send(HttpRequest.Builder request) {
        return HTTP.sendAsync(request.build(), HttpResponse.BodyHandlers.ofString());
    }

    /** A clock that only moves when a test moves it. */
    static final class MovedClock extends Clock {

        private volatile Instant now = Instant.parse(START);

        @Override
        public Instant instant() {
            return now;
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return Clock.fixed(now, zone);
        }
    }

    /** Not a {@code @Configuration}: the application scans com.northgate and must not find it in other tests. */
    static class ReplacedClock {

        @Bean
        @Primary
        MovedClock movedClock() {
            return new MovedClock();
        }
    }
}
