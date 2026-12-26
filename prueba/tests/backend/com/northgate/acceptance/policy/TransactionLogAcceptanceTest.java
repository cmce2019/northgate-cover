package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.CancellationClient.Cancellation.CLOSED;
import static com.northgate.acceptance.policy.EndorsementClient.Change.FIRST;
import static com.northgate.acceptance.policy.EndorsementClient.endorsed;
import static com.northgate.acceptance.policy.PolicyClient.JSON;
import static com.northgate.acceptance.policy.PolicyClient.body;
import static com.northgate.acceptance.policy.PolicyClient.newKey;
import static com.northgate.acceptance.policy.PolicyClient.problem;
import static org.assertj.core.api.Assertions.assertThat;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.Appender;
import ch.qos.logback.core.filter.Filter;
import ch.qos.logback.core.spi.ContextAwareBase;
import ch.qos.logback.core.spi.FilterReply;
import com.northgate.acceptance.Tokens;
import com.northgate.acceptance.TransactionLines;
import com.northgate.app.NorthgateApplication;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.slf4j.LoggerFactory;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;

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

    // S15_AC1

    @Test
    void S15_AC1_each_change_writes_one_line_with_the_ids_that_it_changed(CapturedOutput output) {
        HttpResponse<String> created = createQuoteToReview("Logged Shop");
        String quote = idOf(created, 201);
        assertCommitted(output, created, "CREATE_QUOTE", Map.of("quoteId", quote));

        giveToAnotherAgent(quote);
        HttpResponse<String> reviewed = review(quote, "Reviewed the shop");
        assertThat(reviewed.statusCode()).as(reviewed.body()).isEqualTo(200);
        assertCommitted(output, reviewed, "REVIEW_QUOTE", Map.of("quoteId", quote));

        String issueKey = newKey();
        HttpResponse<String> issue = policies.issue(quote, issueKey);
        String policy = idOf(issue, 201);
        assertThat(movementIds(policy)).hasSize(1);
        assertCommitted(output, issue, "ISSUE_POLICY", Map.of("quoteId", quote, "policyId", policy,
                "movementIds", movementIds(policy), "idempotencyKey", issueKey));

        String endorseKey = newKey();
        HttpResponse<String> endorsement = endorsements.endorse(policy, endorseKey, 0, FIRST.withValue("700000.00"));
        endorsed(endorsement);
        assertThat(movementIds(policy)).hasSize(2);
        assertCommitted(output, endorsement, "ENDORSE_POLICY", Map.of("policyId", policy,
                "movementIds", movementIds(policy).subList(1, 2), "idempotencyKey", endorseKey));

        // Before the endorsement starts, so it is reversed: two movements (R04_AC7).
        String cancelKey = newKey();
        HttpResponse<String> cancellation = cancellations.cancel(policy, cancelKey, 1, CLOSED.on("2027-06-06"));
        assertThat(cancellation.statusCode()).as(cancellation.body()).isEqualTo(200);
        assertThat(movementIds(policy)).hasSize(4);
        assertCommitted(output, cancellation, "CANCEL_POLICY", Map.of("policyId", policy,
                "movementIds", movementIds(policy).subList(2, 4), "idempotencyKey", cancelKey));
    }

    // S15_AC2

    @Test
    void S15_AC2_an_endorsement_rejected_by_a_rule_is_info(CapturedOutput output) {
        String policy = policy("Same Value Shop");
        String key = newKey();

        HttpResponse<String> response = endorsements.endorse(policy, key, 0, FIRST.withValue("300000.00"));

        problem(response, 422, "INSURED_VALUE_UNCHANGED");
        assertRolledBack(output, response, "INFO", "ENDORSE_POLICY",
                Map.of("policyId", policy, "idempotencyKey", key, "errorCode", "INSURED_VALUE_UNCHANGED"));
    }

    @Test
    void S15_AC2_an_endorsement_of_an_old_version_is_a_warning(CapturedOutput output) {
        String policy = policy("Old Version Shop");
        endorsed(endorsements.endorse(policy, 0, FIRST));
        String key = newKey();

        HttpResponse<String> response = endorsements.endorse(policy, key, 0, FIRST.withValue("700000.00"));

        problem(response, 412, "POLICY_CHANGED");
        assertRolledBack(output, response, "WARN", "ENDORSE_POLICY",
                Map.of("policyId", policy, "idempotencyKey", key, "errorCode", "POLICY_CHANGED"));
    }

    /** The API looks for the key again in a second transaction. It finds nothing, so it has no line. */
    @Test
    void S15_AC2_a_second_issue_with_another_key_is_one_warning(CapturedOutput output) {
        String quote = policies.retailQuote("Issued Twice Shop", TODAY);
        policies.issued(quote);
        String key = newKey();

        HttpResponse<String> response = policies.issue(quote, key);

        problem(response, 409, "QUOTE_ALREADY_ISSUED");
        assertRolledBack(output, response, "WARN", "ISSUE_POLICY",
                Map.of("quoteId", quote, "idempotencyKey", key, "errorCode", "QUOTE_ALREADY_ISSUED"));
    }

    @Test
    void S15_AC2_a_review_by_the_creator_is_info(CapturedOutput output) {
        String quote = idOf(createQuoteToReview("Own Quote Shop"), 201);

        HttpResponse<String> response = review(quote, "I like my own shop");

        problem(response, 422, "REVIEWER_IS_CREATOR");
        assertRolledBack(output, response, "INFO", "REVIEW_QUOTE",
                Map.of("quoteId", quote, "errorCode", "REVIEWER_IS_CREATOR"));
    }

    @Test
    void S15_AC2_a_request_with_a_wrong_field_writes_no_line(CapturedOutput output) {
        String policy = policy("Wrong Field Shop");

        HttpResponse<String> wrong = endorsements.endorse(policy, 0, FIRST.withValue("nothing"));
        HttpResponse<String> right = endorsements.endorse(policy, 0, FIRST);

        problem(wrong, 400, "VALIDATION_FAILED");
        endorsed(right);
        assertThat(TransactionLines.of(output, right)).as("the search finds lines").hasSize(1);
        assertThat(TransactionLines.of(output, wrong)).isEmpty();
    }

    // S15_AC3

    @Test
    void S15_AC3_a_commit_that_the_database_rejects_is_unknown(CapturedOutput output) throws Exception {
        String quote = policies.retailQuote("Rejected Commit Shop", TODAY);
        String key = newKey();
        DATABASE.execute("""
                create function reject_commit() returns trigger language plpgsql as $$
                begin raise exception 'rejected at the commit'; end; $$
                """);
        DATABASE.execute("""
                create constraint trigger rejected_commit after insert on policy deferrable initially deferred
                for each row when (new.business_name = 'Rejected Commit Shop') execute function reject_commit()
                """);

        HttpResponse<String> response;
        try {
            response = policies.issue(quote, key);
        } finally {
            DATABASE.execute("drop function reject_commit() cascade");
        }

        assertThat(response.statusCode()).as(response.body()).isBetween(500, 599);
        assertThat(DATABASE.totalsOf(quote)).isEqualTo("0 0 0 0");
        JsonNode line = TransactionLines.onlyOne(output, response);
        // Nothing with these two IDs is stored, so the line is the only place that has them.
        String policy = line.path("policyId").asString("");
        String movement = line.path("movementIds").path(0).asString("");
        assertThat(List.of(policy, movement)).as("IDs in %s", line).allSatisfy(id -> assertThat(UUID.fromString(id)).hasToString(id));
        assertLine(line, response, "WARN", "ISSUE_POLICY", "UNKNOWN", 1, Map.of(
                "quoteId", quote, "policyId", policy, "movementIds", List.of(movement), "idempotencyKey", key));
    }

    @Test
    void S15_AC3_a_commit_whose_answer_is_lost_is_unknown_and_the_same_key_finds_the_policy(CapturedOutput output) {
        String quote = policies.retailQuote("Lost Answer Shop", TODAY);
        String key = newKey();

        HttpResponse<String> lost;
        PROXY.loseNextCommitAnswer();
        try {
            lost = policies.issue(quote, key);
            assertThat(PROXY.stillWaitsForCommit()).as("the proxy still waits for a commit").isFalse();
        } finally {
            PROXY.loseNothing();
        }

        assertThat(lost.statusCode()).as(lost.body()).isBetween(500, 599);
        assertThat(DATABASE.totalsOf(quote)).as("stored, although the API answered with an error").isEqualTo("1 1 1 1");
        String policy = DATABASE.query("select id from policy where quote_id = ?::uuid", quote).getFirst().get("id");
        assertLine(TransactionLines.onlyOne(output, lost), lost, "WARN", "ISSUE_POLICY", "UNKNOWN", 1, Map.of(
                "quoteId", quote, "policyId", policy, "movementIds", movementIds(policy), "idempotencyKey", key));

        HttpResponse<String> repeated = policies.issue(quote, key);

        assertThat(idOf(repeated, 201)).isEqualTo(policy);
        assertCommitted(output, repeated, "ISSUE_POLICY",
                Map.of("quoteId", quote, "policyId", policy, "idempotencyKey", key, "replayed", true));
        assertThat(DATABASE.totalsOf(quote)).isEqualTo("1 1 1 1");
    }

    @Test
    void S15_AC3_a_lock_that_does_not_come_is_rolled_back_without_a_code(CapturedOutput output) throws Exception {
        String policy = policy("Locked Shop");
        String key = newKey();

        HttpResponse<String> response;
        try (Connection _ = lockOf(policy)) {
            response = endorsements.endorse(policy, key, 0, FIRST);
        }

        problem(response, 409, "CONCURRENT_CHANGE");
        assertRolledBack(output, response, "WARN", "ENDORSE_POLICY", Map.of("policyId", policy, "idempotencyKey", key));
        // It waited 3 s for the lock, so a duration in another unit, or from the stopped clock of this test, is wrong.
        assertThat(TransactionLines.onlyOne(output, response).path("durationMs").asLong()).isBetween(2_900L, 5_000L);
    }

    // S15_AC4

    @Test
    void S15_AC4_two_simultaneous_issues_with_one_key_write_three_lines(CapturedOutput output) throws Exception {
        String quote = policies.retailQuote("Two Clicks Shop", TODAY);
        String key = newKey();

        List<HttpResponse<String>> answers = DATABASE.together(
                List.of(quote), List.of(() -> policies.issueLater(quote, key), () -> policies.issueLater(quote, key)));

        List<HttpResponse<String>> replayed = answers.stream().filter(TransactionLogAcceptanceTest::isReplayed).toList();
        assertThat(replayed).hasSize(1);
        HttpResponse<String> second = replayed.getFirst();
        HttpResponse<String> first = answers.get(answers.getFirst() == second ? 1 : 0);
        String policy = idOf(first, 201);
        assertThat(idOf(second, 201)).isEqualTo(policy);
        assertThat(TransactionLines.with(output, "idempotencyKey", key)).hasSize(3);
        assertCommitted(output, first, "ISSUE_POLICY", Map.of("quoteId", quote, "policyId", policy,
                "movementIds", movementIds(policy), "idempotencyKey", key));
        List<JsonNode> ofSecond = TransactionLines.of(output, second);
        assertThat(ofSecond).hasSize(2);
        assertLine(ofSecond.get(0), second, "WARN", "ISSUE_POLICY", "ROLLED_BACK", 1,
                Map.of("quoteId", quote, "idempotencyKey", key, "errorCode", "QUOTE_ALREADY_ISSUED"));
        assertLine(ofSecond.get(1), second, "INFO", "ISSUE_POLICY", "COMMITTED", 2,
                Map.of("quoteId", quote, "policyId", policy, "idempotencyKey", key, "replayed", true));

        HttpResponse<String> later = policies.issue(quote, key);

        assertThat(idOf(later, 201)).isEqualTo(policy);
        assertCommitted(output, later, "ISSUE_POLICY",
                Map.of("quoteId", quote, "policyId", policy, "idempotencyKey", key, "replayed", true));
        assertThat(TransactionLines.with(output, "idempotencyKey", key)).hasSize(4);
    }

    @Test
    void S15_AC4_a_repeated_change_of_a_policy_writes_one_line_without_movements(CapturedOutput output) {
        String policy = policy("Repeated Shop");
        String endorseKey = newKey();
        endorsed(endorsements.endorse(policy, endorseKey, 0, FIRST));
        HttpResponse<String> endorsement = endorsements.endorse(policy, endorseKey, 0, FIRST);
        String cancelKey = newKey();
        cancellations.cancel(policy, cancelKey, 1, CLOSED);
        HttpResponse<String> cancellation = cancellations.cancel(policy, cancelKey, 1, CLOSED);

        assertThat(isReplayed(endorsement)).as(endorsement.body()).isTrue();
        assertCommitted(output, endorsement, "ENDORSE_POLICY",
                Map.of("policyId", policy, "idempotencyKey", endorseKey, "replayed", true));
        assertThat(isReplayed(cancellation)).as(cancellation.body()).isTrue();
        assertCommitted(output, cancellation, "CANCEL_POLICY",
                Map.of("policyId", policy, "idempotencyKey", cancelKey, "replayed", true));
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

    @Test
    void S15_AC6_a_change_is_stored_and_answered_when_its_line_cannot_be_written() {
        var root = (Logger) LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);
        var failing = new FailingAppender();
        HttpResponse<String> created;
        HttpResponse<String> issue;
        HttpResponse<String> endorsement;
        root.addAppender(failing);
        try {
            created = createQuote("Silent Shop", "RETAIL_SHOP", "300000.00", TODAY);
            issue = policies.issue(idOf(created, 201), newKey());
            endorsement = endorsements.endorse(idOf(issue, 201), 0, FIRST);
        } finally {
            root.detachAppender(failing);
        }

        assertThat(failing.operations).as("lines that could not be written")
                .containsExactly("CREATE_QUOTE", "ISSUE_POLICY", "ENDORSE_POLICY");
        JsonNode policy = endorsed(endorsement);
        assertThat(policy.path("versions").path(1).path("annualPremium").asString()).isEqualTo("1386.00");
        assertThat(policies.openPolicy(idOf(issue, 201))).isEqualTo(policy);
        assertThat(policies.openQuote(idOf(created, 201)).path("status").asString()).isEqualTo("ISSUED");
    }

    /** Implements the interface itself: {@code AppenderBase} catches every exception, so it would prove nothing. */
    private static final class FailingAppender extends ContextAwareBase implements Appender<ILoggingEvent> {

        final List<String> operations = new CopyOnWriteArrayList<>();

        @Override
        public void doAppend(ILoggingEvent event) {
            if ("transaction".equals(value(event, "event"))) {
                operations.add(value(event, "operation"));
                throw new IllegalStateException("This line cannot be written");
            }
        }

        private static String value(ILoggingEvent event, String key) {
            return event.getKeyValuePairs() == null ? "" : event.getKeyValuePairs().stream()
                    .filter(pair -> key.equals(pair.key)).map(pair -> String.valueOf(pair.value)).findAny().orElse("");
        }

        @Override
        public String getName() {
            return "failing";
        }

        @Override
        public void setName(String name) {}

        @Override
        public void start() {}

        @Override
        public void stop() {}

        @Override
        public boolean isStarted() {
            return true;
        }

        @Override
        public void addFilter(Filter<ILoggingEvent> filter) {}

        @Override
        public void clearAllFilters() {}

        @Override
        public List<Filter<ILoggingEvent>> getCopyOfAttachedFiltersList() {
            return List.of();
        }

        @Override
        public FilterReply getFilterChainDecision(ILoggingEvent event) {
            return FilterReply.NEUTRAL;
        }
    }

    // Helpers

    private void assertCommitted(
            CapturedOutput output, HttpResponse<String> response, String operation, Map<String, ?> others) {
        assertLine(TransactionLines.onlyOne(output, response), response, "INFO", operation, "COMMITTED", 1, others);
    }

    private void assertRolledBack(CapturedOutput output, HttpResponse<String> response, String level, String operation,
            Map<String, ?> others) {
        assertLine(TransactionLines.onlyOne(output, response), response, level, operation, "ROLLED_BACK", 1, others);
    }

    private static void assertLine(JsonNode line, HttpResponse<String> response, String level, String operation,
            String outcome, int transaction, Map<String, ?> others) {
        TransactionLines.assertLine(line, response, AGENT_ID, level, operation, outcome, transaction, others);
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

    private static boolean isReplayed(HttpResponse<String> response) {
        return response.headers().allValues("Idempotency-Replayed").equals(List.of("true"));
    }

    /** The stored movements of a policy, in the order of their number. */
    private static List<String> movementIds(String policy) {
        return DATABASE.query("select id from premium_movement where policy_id = ?::uuid order by number", policy)
                .stream().map(row -> row.get("id")).toList();
    }

    /** The lock of the policy, held by a transaction of the test until the connection is closed. */
    private static Connection lockOf(String policy) throws SQLException {
        Map<String, String> database = DATABASE.properties();
        Connection connection = DriverManager.getConnection(database.get("spring.datasource.url"),
                database.get("spring.datasource.username"), database.get("spring.datasource.password"));
        connection.setAutoCommit(false);
        try (PreparedStatement lock = connection.prepareStatement("select id from policy where id = ?::uuid for update")) {
            lock.setString(1, policy);
            assertThat(lock.executeQuery().next()).as("%s exists", policy).isTrue();
        }
        return connection;
    }
}
