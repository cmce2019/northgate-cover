package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.PolicyClient.JSON;
import static com.northgate.acceptance.policy.PolicyClient.newKey;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Tokens;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.function.Supplier;
import tools.jackson.databind.JsonNode;

/** Endorses policies over HTTP, with headers that may be wrong or missing. */
final class EndorsementClient {

    private static final HttpClient HTTP = HttpClient.newHttpClient();

    private final int port;
    private final String authorization;

    /** As the agent of the tests that need only one. */
    EndorsementClient(int port) {
        this(port, Tokens.agentA());
    }

    /** @param authorization of {@link Tokens#bearer} */
    EndorsementClient(int port, String authorization) {
        this.port = port;
        this.authorization = authorization;
    }

    /** The three fields of the request. */
    record Change(String insuredValue, String effectiveDate, String reason) {

        /** R03_AC1. */
        static final Change FIRST = new Change("600000.00", "2027-06-24", "New stock");

        Change withValue(String other) {
            return new Change(other, effectiveDate, reason);
        }

        Change on(String date) {
            return new Change(insuredValue, date, reason);
        }

        Change because(String other) {
            return new Change(insuredValue, effectiveDate, other);
        }

        String json() {
            return JSON.writeValueAsString(Map.of(
                    "insuredValue", insuredValue, "effectiveDate", effectiveDate, "reason", reason));
        }
    }

    /** With a new key. The revision is a number, for example 0 for {@code "0"}. */
    HttpResponse<String> endorse(String policyId, int revision, Change change) {
        return endorse(policyId, newKey(), revision, change);
    }

    HttpResponse<String> endorse(String policyId, String key, int revision, Change change) {
        return endorseLater(policyId, key, revision, change).join();
    }

    CompletableFuture<HttpResponse<String>> endorseLater(String policyId, String key, int revision, Change change) {
        return send(policyId, key, etag(revision), change.json());
    }

    /** A header that is null is not sent. */
    HttpResponse<String> endorse(String policyId, String key, String ifMatch, String body) {
        return send(policyId, key, ifMatch, body).join();
    }

    static String etag(int revision) {
        return "\"" + revision + "\"";
    }

    static JsonNode endorsed(HttpResponse<String> response) {
        assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
        return PolicyClient.body(response);
    }

    /**
     * Locks the policies, sends the requests, and lets the policies go when every request waits for one. So the
     * requests are always inside their transactions at the same time.
     */
    static List<HttpResponse<String>> together(PolicyDatabase database, List<String> policyIds,
            List<Supplier<CompletableFuture<HttpResponse<String>>>> requests) throws Exception {
        Map<String, String> properties = database.properties();
        List<CompletableFuture<HttpResponse<String>>> answers;
        try (Connection connection = DriverManager.getConnection(properties.get("spring.datasource.url"),
                properties.get("spring.datasource.username"), properties.get("spring.datasource.password"))) {
            connection.setAutoCommit(false);
            for (String policyId : policyIds) {
                try (PreparedStatement lock =
                        connection.prepareStatement("select id from policy where id = ?::uuid for update")) {
                    lock.setString(1, policyId);
                    assertThat(lock.executeQuery().next()).isTrue();
                }
            }
            answers = requests.stream().map(Supplier::get).toList();
            long limit = System.nanoTime() + Duration.ofSeconds(10).toNanos();
            while (waiting(database) < requests.size() && System.nanoTime() < limit) {
                Thread.sleep(20);
            }
            assertThat(waiting(database)).as("requests that wait for a locked policy").isEqualTo(requests.size());
            connection.rollback();
        }
        return answers.stream().map(CompletableFuture::join).toList();
    }

    private static int waiting(PolicyDatabase database) {
        return Integer.parseInt(database.query("""
                select count(*) as total from pg_stat_activity
                where wait_event_type = 'Lock' and datname = current_database()
                """).getFirst().get("total"));
    }

    private CompletableFuture<HttpResponse<String>> send(String policyId, String key, String ifMatch, String body) {
        HttpRequest.Builder request = HttpRequest.newBuilder(
                        URI.create("http://localhost:" + port + "/api/v1/policies/" + policyId + "/endorsements"))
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
