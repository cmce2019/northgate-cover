package com.northgate.acceptance.quoting;

import static com.northgate.acceptance.quoting.QuotingClient.JSON;
import static com.northgate.acceptance.quoting.QuotingClient.problem;
import static com.northgate.acceptance.quoting.QuotingClient.request;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Postgres;
import com.northgate.app.NorthgateApplication;
import java.net.http.HttpResponse;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.JsonNode;

/** `GET /agent` of the running API: who is working, for the header of the page. */
class CurrentAgentAcceptanceTest {

    private static final PostgreSQLContainer DATABASE = Postgres.create();

    @BeforeAll
    static void startDatabase() {
        DATABASE.start();
    }

    @AfterAll
    static void stopDatabase() {
        DATABASE.stop();
    }

    @Test
    void S22_AC2_the_answer_is_the_agent_of_the_delivered_configuration_and_is_never_cached() {
        try (var running = start()) {
            QuotingClient api = clientOf(running);

            HttpResponse<String> response = api.get("/api/v1/agent");

            assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
            assertThat(response.headers().firstValue("Content-Type").orElse("")).startsWith("application/json");
            assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
            assertThat(JSON.readTree(response.body())).isEqualTo(JSON.readTree("{\"id\": \"agent-a\", \"name\": \"Agent A\"}"));
        }
    }

    @Test
    void S22_AC2_the_answer_is_the_configured_agent_who_also_creates_the_quotes() {
        try (var running = start("--NORTHGATE_AGENT_ID=agent-b", "--NORTHGATE_AGENT_NAME=Zoë Ñíguez")) {
            QuotingClient api = clientOf(running);
            JsonNode expected = JSON.valueToTree(Map.of("id", "agent-b", "name", "Zoë Ñíguez"));

            assertThat(JSON.readTree(api.get("/api/v1/agent").body())).isEqualTo(expected);
            // Nothing in the request chooses the agent.
            assertThat(JSON.readTree(api.get("/api/v1/agent?id=agent-a&name=Agent%20A").body())).isEqualTo(expected);
            JsonNode quote = api.created(request("Agent Shop", "OFFICE", "100000.00", "2026-12-23"));
            assertThat(quote.path("createdBy")).isEqualTo(expected);
        }
    }

    @Test
    void S22_AC2_nobody_can_change_the_agent() {
        try (var running = start()) {
            problem(clientOf(running).post("/api/v1/agent", Map.of("id", "agent-b", "name", "Agent B")), 405, "METHOD_NOT_ALLOWED");
        }
    }

    private static QuotingClient clientOf(ConfigurableApplicationContext running) {
        return new QuotingClient(running.getEnvironment().getProperty("local.server.port", Integer.class));
    }

    /** The clock of the tests is on 23 December 2026. */
    private static ConfigurableApplicationContext start(String... extra) {
        List<String> arguments = new ArrayList<>(List.of("--server.port=0",
                "--spring.datasource.url=" + DATABASE.getJdbcUrl(),
                "--spring.datasource.username=" + DATABASE.getUsername(),
                "--spring.datasource.password=" + DATABASE.getPassword()));
        arguments.addAll(List.of(extra));
        return new SpringApplicationBuilder(NorthgateApplication.class, TestClock.Replacement.class)
                .run(arguments.toArray(String[]::new));
    }
}
