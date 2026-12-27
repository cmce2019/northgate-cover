package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.EndorsementClient.etag;
import static com.northgate.acceptance.policy.PolicyClient.JSON;
import static com.northgate.acceptance.policy.PolicyClient.newKey;

import com.northgate.acceptance.Tokens;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.CompletableFuture;

/** Cancels policies over HTTP, with headers that may be wrong or missing. */
final class CancellationClient {

    private static final HttpClient HTTP = HttpClient.newHttpClient();

    private final int port;
    private final String authorization;

    /** As the agent of the tests that need only one. */
    CancellationClient(int port) {
        this(port, Tokens.agentA());
    }

    /** @param authorization of {@link Tokens#bearer} */
    CancellationClient(int port, String authorization) {
        this.port = port;
        this.authorization = authorization;
    }

    /** The two fields of the request. */
    record Cancellation(String effectiveDate, String reason) {

        /** R04_AC1. */
        static final Cancellation CLOSED = new Cancellation("2027-09-14", "Shop closed");

        Cancellation on(String date) {
            return new Cancellation(date, reason);
        }

        Cancellation because(String other) {
            return new Cancellation(effectiveDate, other);
        }

        String json() {
            return JSON.writeValueAsString(Map.of("effectiveDate", effectiveDate, "reason", reason));
        }
    }

    /** With a new key. The revision is a number, for example 0 for {@code "0"}. */
    HttpResponse<String> cancel(String policyId, int revision, Cancellation cancellation) {
        return cancel(policyId, newKey(), revision, cancellation);
    }

    HttpResponse<String> cancel(String policyId, String key, int revision, Cancellation cancellation) {
        return cancelLater(policyId, key, revision, cancellation).join();
    }

    CompletableFuture<HttpResponse<String>> cancelLater(
            String policyId, String key, int revision, Cancellation cancellation) {
        return send(policyId, key, etag(revision), cancellation.json());
    }

    /** A header that is null is not sent. */
    HttpResponse<String> cancel(String policyId, String key, String ifMatch, String body) {
        return send(policyId, key, ifMatch, body).join();
    }

    private CompletableFuture<HttpResponse<String>> send(String policyId, String key, String ifMatch, String body) {
        HttpRequest.Builder request = HttpRequest.newBuilder(
                        URI.create("http://localhost:" + port + "/api/v1/policies/" + policyId + "/cancellation"))
                .timeout(Duration.ofSeconds(20))
                .header("Content-Type", "application/json")
                .header("Authorization", authorization)
                .POST(HttpRequest.BodyPublishers.ofString(body));
        if (key != null) {
            request.header("Idempotency-Key", key);
        }
        if (ifMatch != null) {
            request.header("If-Match", ifMatch);
        }
        return HTTP.sendAsync(request.build(), HttpResponse.BodyHandlers.ofString());
    }
}
