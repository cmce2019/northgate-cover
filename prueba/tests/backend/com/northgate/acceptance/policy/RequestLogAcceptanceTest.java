package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.EndorsementClient.Change.FIRST;
import static com.northgate.acceptance.policy.EndorsementClient.endorsed;
import static com.northgate.acceptance.policy.PolicyClient.newKey;
import static com.northgate.acceptance.policy.PolicyClient.problem;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.RequestLines;
import com.northgate.app.NorthgateApplication;
import java.net.http.HttpResponse;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.time.Duration;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.stream.Stream;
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
import tools.jackson.databind.JsonNode;

/** What the running API writes on the console for each request, with a database of its own. */
@SpringBootTest(
        classes = {NorthgateApplication.class, PolicyClock.Replacement.class},
        webEnvironment = WebEnvironment.RANDOM_PORT)
@ExtendWith(OutputCaptureExtension.class)
class RequestLogAcceptanceTest {

    private static final String AGENT_ID = "agent-of-the-log";
    private static final String AGENT_NAME = "Name Of The Agent";
    private static final String ENDORSEMENTS = "/api/v1/policies/{policyId}/endorsements";
    private static final PolicyDatabase DATABASE = new PolicyDatabase();

    @LocalServerPort
    int port;

    private PolicyClient policies;
    private EndorsementClient api;

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        DATABASE.properties().forEach((name, value) -> registry.add(name, () -> value));
        registry.add("northgate.agent.id", () -> AGENT_ID);
        registry.add("northgate.agent.name", () -> AGENT_NAME);
    }

    @BeforeEach
    void start() {
        policies = new PolicyClient(port);
        api = new EndorsementClient(port);
    }

    // S14_AC1

    @Test
    void S14_AC1_a_successful_endorsement_writes_one_line_with_its_data(CapturedOutput output) throws Exception {
        String id = policy("Logged Shop");

        long start = System.nanoTime();
        HttpResponse<String> response = api.endorse(id, 0, FIRST);
        long milliseconds = Duration.ofNanos(System.nanoTime() - start).toMillis();
        endorsed(response);

        JsonNode line = onlyLine(output, response);
        assertThat(RequestLines.level(line)).isEqualTo("INFO");
        assertThat(line.path("method").asString("")).isEqualTo("POST");
        assertThat(line.path("route").asString("")).isEqualTo(ENDORSEMENTS);
        assertNumber(line, "status");
        assertThat(line.path("status").asInt()).isEqualTo(200);
        assertNumber(line, "durationMs");
        assertThat(line.path("durationMs").asLong()).isBetween(0L, milliseconds);
        assertThat(line.path("agentId").asString("")).isEqualTo(AGENT_ID);
        assertThat(line.has("errorCode")).as("errorCode in %s", line).isFalse();
        // The log has the ID of an agent, never the name (HLD, Logging).
        assertThat(line.toString()).doesNotContain(AGENT_NAME);
    }

    // S14_AC2

    @Test
    void S14_AC2_a_change_rejected_by_a_rule_is_info(CapturedOutput output) throws Exception {
        HttpResponse<String> response = api.endorse(policy("Same Value Shop"), 0, FIRST.withValue("300000.00"));

        problem(response, 422, "INSURED_VALUE_UNCHANGED");
        assertLine(onlyLine(output, response), "INFO", 422, "INSURED_VALUE_UNCHANGED", ENDORSEMENTS);
    }

    @Test
    void S14_AC2_a_change_of_an_old_version_is_a_warning(CapturedOutput output) throws Exception {
        String id = policy("Old Version Shop");
        endorsed(api.endorse(id, 0, FIRST));

        HttpResponse<String> response = api.endorse(id, 0, FIRST.withValue("700000.00"));

        problem(response, 412, "POLICY_CHANGED");
        assertLine(onlyLine(output, response), "WARN", 412, "POLICY_CHANGED", ENDORSEMENTS);
    }

    @Test
    void S14_AC2_a_change_that_waited_for_a_lock_is_a_warning(CapturedOutput output) throws Exception {
        String id = policy("Locked Shop");

        HttpResponse<String> response;
        try (Connection _ = lockOf(id)) {
            response = api.endorse(id, 0, FIRST);
        }

        problem(response, 409, "CONCURRENT_CHANGE");
        JsonNode line = onlyLine(output, response);
        assertLine(line, "WARN", 409, "CONCURRENT_CHANGE", ENDORSEMENTS);
        // It waited 3 s for the lock (S13_AC2), so a duration in another unit or of only a part is wrong.
        assertThat(line.path("durationMs").asLong()).isBetween(2_900L, 5_000L);
    }

    @Test
    void S14_AC2_a_save_without_a_place_is_a_warning_with_an_unknown_route(CapturedOutput output) throws Exception {
        String id = policy("Full Shop");

        List<HttpResponse<String>> answers;
        try (Connection _ = lockOf(id)) {
            // As S13_AC3. More than the places for saves: those that wait for the lock keep theirs for 3 s, and the
            // others get none in 2 s.
            List<CompletableFuture<HttpResponse<String>>> sent =
                    Stream.generate(() -> api.endorseLater(id, newKey(), 0, FIRST)).limit(10).toList();
            answers = sent.stream().map(CompletableFuture::join).toList();
        }

        List<HttpResponse<String>> withoutPlace =
                answers.stream().filter(answer -> answer.statusCode() == 503).toList();
        assertThat(withoutPlace).as("saves without a place").isNotEmpty();
        for (HttpResponse<String> response : withoutPlace) {
            problem(response, 503, "SERVICE_UNAVAILABLE");
            assertLine(onlyLine(output, response), "WARN", 503, "SERVICE_UNAVAILABLE", "unknown");
        }
    }

    @Test
    void S14_AC2_an_unknown_path_is_info_and_no_line_has_it(CapturedOutput output) throws Exception {
        HttpResponse<String> response = policies.get("/api/v1/nothing/abc");

        problem(response, 404, "NOT_FOUND");
        assertLine(onlyLine(output, response), "INFO", 404, "NOT_FOUND", "unknown");
        assertThat(output.getAll()).doesNotContain("nothing/abc");
    }

    // Helpers

    /** Retail, 300,000.00, from the day of the clock. Returns the ID. */
    private String policy(String name) {
        return policies.issued(policies.retailQuote(name, "2026-12-23")).path("id").asString();
    }

    private JsonNode onlyLine(CapturedOutput output, HttpResponse<String> response) throws InterruptedException {
        return RequestLines.onlyOne(output, response, () -> policies.get("/api/v1/reference-data"));
    }

    private static void assertLine(JsonNode line, String level, int status, String code, String route) {
        assertThat(RequestLines.level(line)).isEqualTo(level);
        assertNumber(line, "status");
        assertThat(line.path("status").asInt()).isEqualTo(status);
        assertThat(line.path("errorCode").asString("")).isEqualTo(code);
        assertThat(line.path("route").asString("")).isEqualTo(route);
    }

    private static void assertNumber(JsonNode line, String field) {
        assertThat(line.path(field).isIntegralNumber()).as("%s is a whole number in %s", field, line).isTrue();
    }

    /** The lock of the policy, held by a transaction of the test until the connection is closed. */
    private static Connection lockOf(String policyId) throws SQLException {
        Map<String, String> database = DATABASE.properties();
        Connection connection = DriverManager.getConnection(database.get("spring.datasource.url"),
                database.get("spring.datasource.username"), database.get("spring.datasource.password"));
        connection.setAutoCommit(false);
        try (PreparedStatement lock = connection.prepareStatement("select id from policy where id = ?::uuid for update")) {
            lock.setString(1, policyId);
            assertThat(lock.executeQuery().next()).as("%s exists", policyId).isTrue();
        }
        return connection;
    }
}
