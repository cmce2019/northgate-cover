package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.CancellationClient.Cancellation.CLOSED;
import static com.northgate.acceptance.policy.EndorsementClient.Change.FIRST;
import static com.northgate.acceptance.policy.PolicyClient.JSON;
import static com.northgate.acceptance.policy.PolicyClient.body;
import static com.northgate.acceptance.policy.PolicyClient.newKey;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Tokens;
import com.northgate.acceptance.TransactionLines;
import com.northgate.app.NorthgateApplication;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;

/** What the running API writes on the console for each transaction that saves, with a database of its own. */
@SpringBootTest(
        classes = {NorthgateApplication.class, PolicyClock.Replacement.class},
        webEnvironment = WebEnvironment.RANDOM_PORT)
@ExtendWith(OutputCaptureExtension.class)
class TransactionLogAcceptanceTest {
    private static final String TODAY = "2026-12-23";
    private static final String AGENT_ID = "agent-of-transactions";
    private static final String AGENT_NAME = "marker-agent-name";
    private static final String AGENT = Tokens.bearer(AGENT_ID, AGENT_NAME);
    private static final HttpClient HTTP = HttpClient.newHttpClient();
    private static final PolicyDatabase DATABASE = new PolicyDatabase();
    private static final CommitProxy PROXY = new CommitProxy(DATABASE.properties().get("spring.datasource.url"));

    @LocalServerPort
    int port;

    private PolicyClient policies;
    private EndorsementClient endorsements;
    private CancellationClient cancellations;

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        DATABASE.properties().forEach((name, value) -> registry.add(name, () -> value));
        registry.add("spring.datasource.url", PROXY::jdbcUrl);
    }

    @BeforeEach
    void start() {
        policies = new PolicyClient(port, AGENT);
        endorsements = new EndorsementClient(port, AGENT);
        cancellations = new CancellationClient(port, AGENT);
    }

    // S15_AC6

    @Test
    void S15_AC6_no_line_has_a_name_a_reason_or_a_comment(CapturedOutput output) {
        List<HttpResponse<String>> answers = new ArrayList<>();
        HttpResponse<String> created = createQuoteToReview("marker-business-name");
        answers.add(created);
        String quote = idOf(created, 201);
        answers.add(review(quote, "marker-rejected-comment"));
        giveToAnotherAgent(quote);
        answers.add(review(quote, "marker-comment"));
        HttpResponse<String> issue = policies.issue(quote, newKey());
        answers.add(issue);
        String policy = idOf(issue, 201);
        answers.add(endorsements.endorse(policy, 0, FIRST.withValue("600000.00").because("marker-unchanged-reason")));
        answers.add(endorsements.endorse(policy, 0, FIRST.withValue("700000.00").because("marker-endorsement-reason")));
        answers.add(cancellations.cancel(policy, 0, CLOSED.because("marker-old-version-reason")));
        answers.add(cancellations.cancel(policy, 1, CLOSED.because("marker-cancellation-reason")));

        assertThat(answers).extracting(HttpResponse::statusCode).containsExactly(201, 422, 200, 201, 422, 200, 412, 200);
        for (HttpResponse<String> answer : answers) {
            assertThat(TransactionLines.onlyOne(output, answer).toString()).doesNotContainIgnoringCase("marker-");
        }
    }

    /** Retail, 300,000.00, from the day of the clock. Returns the ID. */
    private String policy(String name) {
        return idOf(policies.issue(policies.retailQuote(name, TODAY), newKey()), 201);
    }

    /** It waits for a review and starts on 1 February. */
    private HttpResponse<String> createQuoteToReview(String name) {
        return createQuote(name, "RESTAURANT", "600000.00", "2027-02-01");
    }

    private HttpResponse<String> createQuote(String name, String type, String insuredValue, String startDate) {
        return post("/api/v1/quotes",
                Map.of("businessName", name, "businessType", type, "insuredValue", insuredValue, "startDate", startDate));
    }

    private HttpResponse<String> review(String quote, String comment) {
        return post("/api/v1/quotes/" + quote + "/review", Map.of("decision", "APPROVED", "comment", comment));
    }

    /** Nobody can review a quote of their own (R07_AC4), and these tests have one agent. */
    private static void giveToAnotherAgent(String quote) {
        try {
            DATABASE.execute("update quote set created_by_id = 'another-agent' where id = ?::uuid", quote);
        } catch (SQLException e) {
            throw new AssertionError("The creator of the quote did not change", e);
        }
    }

    private HttpResponse<String> post(String path, Map<String, String> body) {
        HttpRequest request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))
                .timeout(Duration.ofSeconds(20))
                .header("Authorization", AGENT)
                .header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(body)))
                .build();
        return HTTP.sendAsync(request, HttpResponse.BodyHandlers.ofString()).join();
    }

    private static String idOf(HttpResponse<String> response, int status) {
        assertThat(response.statusCode()).as(response.body()).isEqualTo(status);
        return body(response).path("id").asString();
    }
}
