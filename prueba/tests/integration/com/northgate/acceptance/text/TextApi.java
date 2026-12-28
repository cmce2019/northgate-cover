package com.northgate.acceptance.text;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Tokens;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** Sends one text in each place where an agent writes one, and reads it back over HTTP and with SQL. */
final class TextApi {

    /** Where an agent writes a text. The two previews take it and store nothing. */
    enum Place {
        NAME("businessName", 200),
        COMMENT("comment", 500),
        ENDORSEMENT("reason", 500),
        CANCELLATION("reason", 500),
        ENDORSEMENT_PREVIEW("reason", 500),
        CANCELLATION_PREVIEW("reason", 500);

        final String field;
        final int limit;

        Place(String field, int limit) {
            this.field = field;
            this.limit = limit;
        }
    }

    /** The same text in the answer to the {@code POST}, in the next {@code GET} and in the database. */
    record Kept(String answer, String nextGet, String stored) {

        static Kept as(String text) {
            return new Kept(text, text, text);
        }
    }

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final HttpClient HTTP = HttpClient.newHttpClient();
    /** Another agent than the one of every other request: nobody reviews a quote of his own. */
    private static final String REVIEWER = Tokens.bearer("agent-b", "Agent B");

    private final int port;
    private final PostgreSQLContainer database;

    TextApi(int port, PostgreSQLContainer database) {
        this.port = port;
        this.database = database;
    }

    /** What the text is sent to: nothing for a name, a quote that waits for a review, or a policy with one endorsement. */
    String newTarget(Place place) {
        if (place == Place.NAME) {
            return "";
        }
        if (place == Place.COMMENT) {
            return id(expect(201, post("/quotes", quote("RESTAURANT", "600000.00", "\"Reviewed Bar\""))));
        }
        String quoteId = id(expect(201, post("/quotes", quote("RETAIL_SHOP", "300000.00", "\"Changed Shop\""))));
        String policyId = id(expect(201, post("/policies", "{\"quoteId\": \"" + quoteId + "\"}")));
        expect(200, change(policyId, "/endorsements", 0, newKey(), endorsement("600000.00", "\"Before the text\"")));
        return policyId;
    }

    HttpResponse<String> send(Place place, String target, String text) {
        return send(place, target, newKey(), text);
    }

    /** The JSON is only ASCII: a client may repair a broken character that it sends as itself, and never an escape. */
    HttpResponse<String> send(Place place, String target, String key, String text) {
        String json = escaped(text);
        String cancellation = "{\"effectiveDate\": \"2027-06-06\", \"reason\": " + json + "}";
        return switch (place) {
            case NAME -> post("/quotes", quote("RETAIL_SHOP", "300000.00", json));
            case COMMENT -> send(to("/quotes/" + target + "/review", REVIEWER),
                    "{\"decision\": \"APPROVED\", \"comment\": " + json + "}");
            case ENDORSEMENT -> change(target, "/endorsements", 1, key, endorsement("700000.00", json));
            case CANCELLATION -> change(target, "/cancellation", 1, key, cancellation);
            case ENDORSEMENT_PREVIEW -> change(target, "/endorsements/preview", 1, null, endorsement("700000.00", json));
            case CANCELLATION_PREVIEW -> change(target, "/cancellation/preview", 1, null, cancellation);
        };
    }

    /** {@code accepted}, or the status, the code and each wrong field with its code. */
    static String outcome(HttpResponse<String> response) {
        if (response.statusCode() < 300) {
            return "accepted";
        }
        JsonNode problem = JSON.readTree(response.body());
        List<String> fields = problem.path("errors").valueStream()
                .map(error -> error.path("field").asString() + " " + error.path("code").asString()).toList();
        return response.statusCode() + " " + problem.path("code").asString() + " " + fields;
    }

    /** Sends the text to a new target, where it has to be accepted. */
    Kept keep(Place place, String text) {
        HttpResponse<String> response = send(place, newTarget(place), text);
        assertThat(outcome(response)).as("%s with %s", place, shown(text)).isEqualTo("accepted");
        return kept(place, response);
    }

    Kept kept(Place place, HttpResponse<String> response) {
        JsonNode answer = JSON.readTree(response.body());
        String id = id(answer);
        return switch (place) {
            case NAME -> new Kept(answer.path("businessName").asString(), read("/quotes/" + id).path("businessName").asString(),
                    query("select business_name from quote where id = ?::uuid", id));
            case COMMENT -> new Kept(answer.path("review").path("comment").asString(),
                    read("/quotes/" + id).path("review").path("comment").asString(),
                    query("select review_comment from quote where id = ?::uuid", id));
            case ENDORSEMENT, CANCELLATION -> new Kept(lastReason(answer), lastReason(read("/policies/" + id)),
                    query("select reason from premium_movement where policy_id = ?::uuid order by number desc limit 1", id));
            case ENDORSEMENT_PREVIEW, CANCELLATION_PREVIEW -> throw new IllegalArgumentException(place + " stores nothing");
        };
    }

    /** Everything that a rejected request could have stored: quotes, reviews, versions, movements and keys. */
    String totals() {
        return query("""
                select concat_ws(' ', count(*), count(review_comment), (select count(*) from policy_version),
                    (select count(*) from premium_movement), (select count(*) from idempotency_record)) from quote
                """);
    }

    static String newKey() {
        return UUID.randomUUID().toString();
    }

    /** As a JSON text. Everything but simple letters is an escape of one UTF-16 unit, also half a pair. */
    static String escaped(String text) {
        StringBuilder json = new StringBuilder("\"");
        for (char unit : text.toCharArray()) {
            if (unit >= ' ' && unit <= '~' && unit != '"' && unit != '\\') {
                json.append(unit);
            } else {
                json.append(String.format("\\u%04x", (int) unit));
            }
        }
        return json.append('"').toString();
    }

    /** For the message of a failure. */
    static String shown(String text) {
        String json = escaped(text);
        return json.length() <= 60 ? json : json.substring(0, 60) + "... of " + text.length() + " units";
    }

    private static String quote(String type, String insuredValue, String name) {
        return """
                {"businessName": %s, "businessType": "%s", "insuredValue": "%s", "startDate": "2026-12-23"}
                """.formatted(name, type, insuredValue);
    }

    private static String endorsement(String insuredValue, String reason) {
        return """
                {"insuredValue": "%s", "effectiveDate": "2027-06-24", "reason": %s}
                """.formatted(insuredValue, reason);
    }

    private static String id(JsonNode body) {
        return body.path("id").asString();
    }

    private static String lastReason(JsonNode policy) {
        JsonNode movements = policy.path("movements");
        return movements.path(movements.size() - 1).path("reason").asString();
    }

    private JsonNode read(String path) {
        return expect(200, send(to(path, Tokens.agentA()).GET()));
    }

    private HttpResponse<String> post(String path, String body) {
        return send(to(path, Tokens.agentA()).header("Idempotency-Key", newKey()), body);
    }

    private HttpResponse<String> change(String policyId, String path, int revision, String key, String body) {
        HttpRequest.Builder request = to("/policies/" + policyId + path, Tokens.agentA()).header("If-Match", "\"" + revision + "\"");
        return send(key == null ? request : request.header("Idempotency-Key", key), body);
    }

    private HttpRequest.Builder to(String path, String authorization) {
        return HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/v1" + path)).timeout(Duration.ofSeconds(20))
                .header("Authorization", authorization);
    }

    private static HttpResponse<String> send(HttpRequest.Builder request, String body) {
        return send(request.header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(body)));
    }

    private static HttpResponse<String> send(HttpRequest.Builder request) {
        return HTTP.sendAsync(request.build(), HttpResponse.BodyHandlers.ofString()).join();
    }

    private static JsonNode expect(int status, HttpResponse<String> response) {
        assertThat(response.statusCode()).as(response.body()).isEqualTo(status);
        return JSON.readTree(response.body());
    }

    /** The only value of the only row. */
    private String query(String sql, String... parameters) {
        try (var connection = DriverManager.getConnection(database.getJdbcUrl(), database.getUsername(), database.getPassword());
                var statement = connection.prepareStatement(sql)) {
            for (int i = 0; i < parameters.length; i++) {
                statement.setString(i + 1, parameters[i]);
            }
            try (var result = statement.executeQuery()) {
                assertThat(result.next()).isTrue();
                return result.getString(1);
            }
        } catch (SQLException e) {
            throw new AssertionError(sql, e);
        }
    }
}
