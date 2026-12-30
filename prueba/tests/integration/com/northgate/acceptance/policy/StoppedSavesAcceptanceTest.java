package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.CancellationClient.Cancellation.CLOSED;
import static com.northgate.acceptance.policy.EndorsementClient.Change.FIRST;
import static com.northgate.acceptance.policy.PolicyClient.JSON;
import static com.northgate.acceptance.policy.PolicyClient.body;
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
import java.sql.SQLException;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CompletableFuture;
import java.util.function.Consumer;
import java.util.function.Supplier;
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
import tools.jackson.databind.node.ObjectNode;

/**
 * Create, review, issue, endorse and cancel when the database stops their transaction. One running API with its
 * delivered limits and a database of its own. The five run together: the API has no place for a sixth save.
 */
@SpringBootTest(
        classes = {NorthgateApplication.class, PausingClock.Replacement.class},
        webEnvironment = WebEnvironment.RANDOM_PORT)
class StoppedSavesAcceptanceTest {
    private static final String TODAY = "2026-12-23";
    /** What PostgreSQL also does, very rarely, when a wait for a lock reaches its limit. The connection stays open. */
    private static final String CANCEL = "perform pg_cancel_backend(pg_backend_pid()); perform pg_sleep(8);";

    private static final HttpClient HTTP = HttpClient.newHttpClient();
    private static final PolicyDatabase DATABASE = new PolicyDatabase();
    private static final CommitProxy PROXY = new CommitProxy(DATABASE.properties().get("spring.datasource.url"));

    @LocalServerPort
    int port;

    @Autowired
    PausingClock clock;

    private PolicyClient policies;
    private EndorsementClient endorsements;
    private CancellationClient cancellations;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        DATABASE.properties().forEach((name, value) -> registry.add(name, () -> value));
        registry.add("spring.datasource.url", PROXY::jdbcUrl);
    }

    @BeforeEach
    void start() {
        policies = new PolicyClient(port);
        endorsements = new EndorsementClient(port);
        cancellations = new CancellationClient(port);
    }

    @AfterEach
    void stopFaults() {
        clock.resume();
        PROXY.loseNothing();
    }

    /** When the trigger of the test runs. */
    enum Moment {
        WRITE("create trigger fault_%1$s before %2$s on %1$s for each row when (%3$s) execute function fault()"),
        COMMIT("create constraint trigger fault_%1$s after %2$s on %1$s deferrable initially deferred "
                + "for each row when (%3$s) execute function fault()");

        private final String trigger;

        Moment(String trigger) {
            this.trigger = trigger;
        }
    }

    enum Kind { CREATE, REVIEW, ISSUE, ENDORSE, CANCEL }

    /**
     * One request that can be sent again without a change.
     *
     * @param row the quote or policy that it locks. Empty for a new quote
     * @param nothingStored fails when the request changed something
     * @param stored checks the answer and the data after the request succeeded
     */
    private record Save(Kind kind, Optional<Row> row, Supplier<CompletableFuture<HttpResponse<String>>> request,
            Runnable nothingStored, Consumer<HttpResponse<String>> stored) {}

    private record Row(String table, String id) {}

    @Test
    void S13_AC4_an_issue_whose_commit_answer_is_lost_is_found_with_the_same_key() {
        String quote = policies.retailQuote("Lost Issue Shop", TODAY);
        String key = newKey();

        HttpResponse<String> lost = withLostCommitAnswer(() -> policies.issueLater(quote, key));

        problem(lost, 503, "SERVICE_UNAVAILABLE");
        assertThat(DATABASE.totalsOf(quote)).as("stored, although the answer was lost").isEqualTo("1 1 1 1");
        String id = DATABASE.query("select id from policy where quote_id = ?::uuid", quote).getFirst().get("id");
        HttpResponse<String> repeated = policies.issue(quote, key);
        JsonNode policy = PolicyClient.issued(repeated);
        assertThat(repeated.headers().allValues("Idempotency-Replayed")).containsExactly("true");
        assertThat(policy.path("id").asString()).isEqualTo(id);
        assertThat(policy).isEqualTo(policies.openPolicy(id));
        assertThat(DATABASE.totalsOf(quote)).isEqualTo("1 1 1 1");
    }

    // The five saves. The name decides which of them the trigger of a test finds.

    private Save save(Kind kind, String name) {
        return switch (kind) {
            case CREATE -> creation(name + " Create");
            case REVIEW -> review(name + " Review");
            case ISSUE -> issue(name + " Issue");
            case ENDORSE -> endorsement(name);
            case CANCEL -> cancellation(name);
        };
    }

    private Save creation(String name) {
        Supplier<String> stored = () -> DATABASE.query("""
                select concat_ws(' ', count(distinct q.id), count(r.id)) as total
                from quote q left join quote_review_reason r on r.quote_id = q.id where q.business_name = ?
                """, name).getFirst().get("total");
        return new Save(Kind.CREATE, Optional.empty(), () -> createToReview(name),
                () -> assertThat(stored.get()).as("quotes and reasons").isEqualTo("0 0"),
                response -> {
                    assertThat(response.statusCode()).as(response.body()).isEqualTo(201);
                    JsonNode quote = body(response);
                    assertThat(quote.path("annualPremium").asString()).isEqualTo("2244.00");
                    assertThat(policies.openQuote(id(quote))).isEqualTo(quote);
                    assertThat(stored.get()).as("quotes and reasons").isEqualTo("1 1");
                });
    }

    private Save review(String name) {
        String quote = quoteToReview(name);
        JsonNode before = policies.openQuote(quote);
        return new Save(Kind.REVIEW, Optional.of(new Row("quote", quote)), () -> review(quote, "APPROVED", "Seen on site"),
                () -> assertThat(policies.openQuote(quote)).isEqualTo(before),
                response -> {
                    assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
                    assertThat(body(response)).isEqualTo(approved(before, "Seen on site"));
                    assertThat(policies.openQuote(quote)).isEqualTo(body(response));
                });
    }

    private Save issue(String name) {
        String quote = policies.retailQuote(name, TODAY);
        JsonNode before = policies.openQuote(quote);
        String key = newKey();
        return new Save(Kind.ISSUE, Optional.of(new Row("quote", quote)), () -> policies.issueLater(quote, key),
                () -> {
                    assertThat(policies.openQuote(quote)).isEqualTo(before);
                    assertThat(DATABASE.totalsOf(quote)).isEqualTo("0 0 0 0");
                },
                response -> {
                    JsonNode policy = PolicyClient.issued(response);
                    assertNotReplayed(response);
                    assertThat(policies.openPolicy(id(policy))).isEqualTo(policy);
                    assertThat(policies.openQuote(quote).path("status").asString()).isEqualTo("ISSUED");
                    assertThat(DATABASE.totalsOf(quote)).isEqualTo("1 1 1 1");
                });
    }

    private Save endorsement(String reason) {
        JsonNode policy = policies.issued(policies.retailQuote("Endorsed Shop", TODAY));
        String key = newKey();
        return change(Kind.ENDORSE, policy,
                () -> endorsements.endorseLater(id(policy), key, 0, FIRST.because(reason)), "376.96", "1 2 2 2");
    }

    /** 100 days of 365 left of 630.00. */
    private Save cancellation(String reason) {
        JsonNode policy = policies.issued(policies.retailQuote("Cancelled Shop", TODAY));
        String key = newKey();
        return change(Kind.CANCEL, policy,
                () -> cancellations.cancelLater(id(policy), key, 0, CLOSED.because(reason)), "-172.60", "1 1 2 2");
    }

    private Save change(Kind kind, JsonNode policy, Supplier<CompletableFuture<HttpResponse<String>>> request,
            String amount, String totals) {
        String quote = policy.path("quoteId").asString();
        return new Save(kind, Optional.of(new Row("policy", id(policy))), request,
                () -> {
                    assertThat(policies.openPolicy(id(policy))).isEqualTo(policy);
                    assertThat(DATABASE.totalsOf(quote)).isEqualTo("1 1 1 1");
                },
                response -> {
                    assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
                    assertNotReplayed(response);
                    assertThat(body(response).path("movements").path(1).path("amount").asString()).isEqualTo(amount);
                    assertThat(policies.openPolicy(id(policy))).isEqualTo(body(response));
                    assertThat(DATABASE.totalsOf(quote)).isEqualTo(totals);
                });
    }

    private static HttpResponse<String> withLostCommitAnswer(Supplier<CompletableFuture<HttpResponse<String>>> request) {
        PROXY.loseNextCommitAnswer();
        HttpResponse<String> response = request.get().join();
        assertThat(PROXY.stillWaitsForCommit()).as("the proxy still waits for a commit").isFalse();
        return response;
    }

    private static RowLock lock(Row row) throws SQLException {
        return row.table().equals("quote") ? RowLock.ofQuote(DATABASE, row.id()) : RowLock.ofPolicy(DATABASE, row.id());
    }

    private static void assertNotReplayed(HttpResponse<String> response) {
        assertThat(response.headers().allValues("Idempotency-Replayed")).isEmpty();
    }

    private static JsonNode approved(JsonNode before, String comment) {
        assertThat(before.path("canReview").asBoolean(false)).as("another agent created it").isTrue();
        assertThat(before.path("issueBy").asString("")).isEqualTo("2027-01-22");
        ObjectNode expected = before.deepCopy().asObject();
        expected.put("status", "READY");
        expected.put("canReview", false);
        // The clock of the test does not move. PostgreSQL keeps its microseconds.
        expected.set("review", JSON.readTree("""
                {"decision": "APPROVED", "comment": "%s", "reviewedBy": {"id": "agent-a", "name": "Agent A"},
                 "reviewedAt": "2026-12-23T09:15:30.123456Z"}
                """.formatted(comment)));
        return expected;
    }

    private CompletableFuture<HttpResponse<String>> createToReview(String name) {
        return post("/api/v1/quotes", Map.of("businessName", name, "businessType", "RESTAURANT",
                "insuredValue", "600000.00", "startDate", "2027-02-01"));
    }

    /** Nobody can review a quote of their own (R07_AC4), and these tests have one agent. */
    private String quoteToReview(String name) {
        HttpResponse<String> response = createToReview(name).join();
        assertThat(response.statusCode()).as(response.body()).isEqualTo(201);
        String quote = id(body(response));
        try {
            DATABASE.execute("update quote set created_by_id = 'another-agent' where id = ?::uuid", quote);
        } catch (SQLException e) {
            throw new AssertionError("The creator of the quote did not change", e);
        }
        return quote;
    }

    private CompletableFuture<HttpResponse<String>> review(String quote, String decision, String comment) {
        return post("/api/v1/quotes/" + quote + "/review", Map.of("decision", decision, "comment", comment));
    }

    private CompletableFuture<HttpResponse<String>> post(String path, Map<String, String> body) {
        HttpRequest request = Tokens.asAgentA(HttpRequest.newBuilder(URI.create("http://localhost:" + port + path)))
                .timeout(ofSeconds(20))
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(body)))
                .build();
        return HTTP.sendAsync(request, HttpResponse.BodyHandlers.ofString());
    }

    private static String id(JsonNode resource) {
        return resource.path("id").asString();
    }
}
