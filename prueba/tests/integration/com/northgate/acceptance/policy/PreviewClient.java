package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.EndorsementClient.etag;

import com.northgate.acceptance.Tokens;
import com.northgate.acceptance.policy.CancellationClient.Cancellation;
import com.northgate.acceptance.policy.EndorsementClient.Change;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.concurrent.CompletableFuture;

/** Asks over HTTP for the money of a change, with headers that may be wrong or missing. */
final class PreviewClient {

    private static final HttpClient HTTP = HttpClient.newHttpClient();

    /** What a preview is about, with its address below the one of the policy. */
    enum Kind {
        ENDORSEMENT("/endorsements"),
        CANCELLATION("/cancellation");

        final String path;

        Kind(String path) {
            this.path = path;
        }
    }

    private final int port;
    private final String authorization;

    /** As the agent of the tests that need only one. */
    PreviewClient(int port) {
        this(port, Tokens.agentA());
    }

    /** @param authorization of {@link Tokens#bearer} */
    PreviewClient(int port, String authorization) {
        this.port = port;
        this.authorization = authorization;
    }

    /** Without a key. The revision is a number, for example 0 for {@code "0"}. */
    HttpResponse<String> endorsement(String policyId, int revision, Change change) {
        return endorsementLater(policyId, revision, change).join();
    }

    CompletableFuture<HttpResponse<String>> endorsementLater(String policyId, int revision, Change change) {
        return send(Kind.ENDORSEMENT, policyId, null, etag(revision), change.json());
    }

    HttpResponse<String> cancellation(String policyId, int revision, Cancellation cancellation) {
        return cancellationLater(policyId, revision, cancellation).join();
    }

    CompletableFuture<HttpResponse<String>> cancellationLater(String policyId, int revision, Cancellation cancellation) {
        return send(Kind.CANCELLATION, policyId, null, etag(revision), cancellation.json());
    }

    /** A header that is null is not sent. */
    HttpResponse<String> preview(Kind kind, String policyId, String key, String ifMatch, String body) {
        return send(kind, policyId, key, ifMatch, body).join();
    }

    private CompletableFuture<HttpResponse<String>> send(
            Kind kind, String policyId, String key, String ifMatch, String body) {
        HttpRequest.Builder request = HttpRequest.newBuilder(URI.create(
                        "http://localhost:" + port + "/api/v1/policies/" + policyId + kind.path + "/preview"))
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
