package com.northgate.app.web.filter;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Postgres;
import com.northgate.acceptance.RawApi;
import com.northgate.acceptance.Tokens;
import com.northgate.app.NorthgateApplication;
import com.northgate.app.RawHttp;
import java.util.Map;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * Requests that are refused. Before the firewall of Spring Security looks at the token, a 401 would tell the page that
 * the session ended, although the token is good.
 */
@SpringBootTest(classes = NorthgateApplication.class, webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
class RefusedRequestsTest {

    private static final PostgreSQLContainer DATABASE = startDatabase();

    @SuppressWarnings("resource") // Testcontainers removes it when the JVM ends
    private static PostgreSQLContainer startDatabase() {
        PostgreSQLContainer database = Postgres.create();
        database.start();
        return database;
    }

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", DATABASE::getJdbcUrl);
        registry.add("spring.datasource.username", DATABASE::getUsername);
        registry.add("spring.datasource.password", DATABASE::getPassword);
    }

    @Value("${local.server.port}")
    private int port;

    @ParameterizedTest
    @ValueSource(strings = {"GET /api/v1/quotes;x", "GET //api/v1/quotes", "FOO /api/v1/quotes"})
    void NFR2_AC5_an_address_or_method_that_is_refused_is_malformed_and_never_a_lost_session(String line) {
        RawHttp.Answer usual = send("GET /api/v1/quotes");
        assertThat(usual.status()).isEqualTo(200);

        RawHttp.Answer answer = send(line);

        assertThat(answer.status()).isEqualTo(400);
        assertThat(answer.header("Content-Type")).startsWith("application/problem+json");
        assertThat(answer.json().path("code").asString()).isEqualTo("MALFORMED_REQUEST");
        assertThat(answer.json().path("correlationId").asString()).isEqualTo(answer.header("X-Correlation-Id"));
    }

    /** PostgreSQL cannot store such a text, so a change with this author would fail. */
    @ParameterizedTest
    @ValueSource(strings = {"sub", "name"})
    void E04_AC2_a_token_with_a_zero_byte_in_its_agent_is_not_accepted(String claim) {
        var api = new RawApi(port);
        Map<String, Object> claims = Tokens.claims("agent-a", "Agent A");
        assertThat(api.get("/api/v1/agent", "Authorization", Tokens.bearer(Tokens.sign(claims)))
                        .statusCode())
                .isEqualTo(200);
        claims.put(claim, "Agent\0A");

        var answer = api.get("/api/v1/agent", "Authorization", Tokens.bearer(Tokens.sign(claims)));

        RawApi.problem(answer, 401, "UNAUTHENTICATED");
    }

    private RawHttp.Answer send(String line) {
        return RawHttp.send(
                "localhost",
                port,
                RawHttp.request(line + " HTTP/1.1", "Host: localhost", "Authorization: " + Tokens.agentA()));
    }
}
