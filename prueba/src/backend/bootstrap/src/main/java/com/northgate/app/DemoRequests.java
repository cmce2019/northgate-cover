package com.northgate.app;

import com.northgate.app.DemoPolicies.Agent;
import com.northgate.app.DemoPolicies.Change;
import com.northgate.app.DemoPolicies.PolicyRow;
import com.northgate.app.DemoPolicies.QuoteRow;
import com.northgate.app.DemoPolicies.Review;
import java.io.IOException;
import java.io.UncheckedIOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.function.IntConsumer;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * Creates the data of {@link DemoPolicies} with the requests of the page, so that every rule holds. Any answer from 300 on
 * stops it.
 */
final class DemoRequests {

    private static final Duration LIMIT = Duration.ofSeconds(30);
    private static final JsonMapper JSON = JsonMapper.builder().build();

    private final HttpClient http =
            HttpClient.newBuilder().version(HttpClient.Version.HTTP_1_1).build();
    private final URI api;
    private final Map<Agent, String> tokens;
    private final LocalDate today;
    private final IntConsumer atDay;

    /** @param atDay sets the clock of the application to the day of the next request */
    DemoRequests(URI api, Map<Agent, String> tokens, LocalDate today, IntConsumer atDay) {
        this.api = api;
        this.tokens = Map.copyOf(tokens);
        this.today = today;
        this.atDay = atDay;
    }

    private record Answer(JsonNode body, String etag) {}

    /** @return {@code false} if there is a quote already, and then nothing is sent but the question */
    boolean add() {
        try (http) {
            if (send(request("/quotes", Agent.ALBA).GET())
                            .body()
                            .path("totalItems")
                            .asInt()
                    > 0) {
                return false;
            }
            DemoPolicies.POLICIES.forEach(this::addPolicy);
            DemoPolicies.QUOTES.forEach(this::addQuote);
            return true;
        }
    }

    private void addPolicy(PolicyRow row) {
        String quoteId = quote(
                row.name(),
                row.type(),
                row.value(),
                row.agent(),
                row.quoteDay(),
                row.startDay(),
                DemoPolicies.SEEN_ON_SITE);
        atDay.accept(row.quoteDay());
        Answer policy = post("/policies", row.agent(), null, Map.of("quoteId", quoteId));
        String path = "/policies/" + policy.body().path("id").asString();
        for (Change change : row.changes()) {
            atDay.accept(change.day());
            var body = new HashMap<String, String>();
            body.put("effectiveDate", day(change.effectiveDay()));
            body.put("reason", change.reason());
            if (change.value() == null) {
                policy = post(path + "/cancellation", row.agent(), policy.etag(), body);
            } else {
                body.put("insuredValue", change.value());
                policy = post(path + "/endorsements", row.agent().other(), policy.etag(), body);
            }
        }
    }

    private void addQuote(QuoteRow row) {
        quote(row.name(), row.type(), row.value(), row.agent(), row.quoteDay(), row.startDay(), row.review());
    }

    /**
     * The review is sent only if the quote waits for one: with other thresholds the data shows other statuses, and the
     * command does not stop.
     */
    private String quote(
            String name, String type, String value, Agent agent, int quoteDay, int startDay, Review review) {
        atDay.accept(quoteDay);
        JsonNode quote = post(
                        "/quotes",
                        agent,
                        null,
                        Map.of(
                                "businessName",
                                name,
                                "businessType",
                                type,
                                "insuredValue",
                                value,
                                "startDate",
                                day(startDay)))
                .body();
        String id = quote.path("id").asString();
        if (review != null && quote.path("status").asString().equals("PENDING_REVIEW")) {
            atDay.accept(quoteDay);
            post(
                    "/quotes/" + id + "/review",
                    agent.other(),
                    null,
                    Map.of("decision", review.decision(), "comment", review.comment()));
        }
        return id;
    }

    private String day(int fromToday) {
        return today.plusDays(fromToday).toString();
    }

    private Answer post(String path, Agent agent, String etag, Map<String, String> body) {
        HttpRequest.Builder request = request(path, agent)
                .header("Content-Type", "application/json")
                .header("Idempotency-Key", UUID.randomUUID().toString())
                .POST(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(body)));
        if (etag != null) {
            request.header("If-Match", etag);
        }
        return send(request);
    }

    private HttpRequest.Builder request(String path, Agent agent) {
        return HttpRequest.newBuilder(URI.create(api + path))
                .timeout(LIMIT)
                .header("Authorization", "Bearer " + tokens.get(agent));
    }

    private Answer send(HttpRequest.Builder builder) {
        HttpRequest request = builder.build();
        try {
            HttpResponse<String> response = http.send(request, HttpResponse.BodyHandlers.ofString());
            JsonNode body = JSON.readTree(response.body());
            if (response.statusCode() >= 300) {
                throw new IllegalStateException("The API answered " + response.statusCode() + " to " + request.method()
                        + " " + request.uri().getPath() + ": "
                        + body.path("code").asString());
            }
            return new Answer(body, response.headers().firstValue("ETag").orElse(null));
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException("Stopped while waiting for the API", e);
        }
    }
}
