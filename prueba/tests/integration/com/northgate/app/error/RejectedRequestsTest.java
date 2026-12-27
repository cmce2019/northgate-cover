package com.northgate.app.web.error;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Postgres;
import com.northgate.acceptance.Tokens;
import com.northgate.app.NorthgateApplication;
import com.northgate.app.RawHttp;
import jakarta.servlet.Filter;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.JsonNode;

/** Requests that fail before a controller: in Tomcat, in a filter or while Spring MVC reads them. */
@SpringBootTest(classes = NorthgateApplication.class, webEnvironment = SpringBootTest.WebEnvironment.RANDOM_PORT)
@Import(RejectedRequestsTest.FailingFilter.class)
@ExtendWith(OutputCaptureExtension.class)
class RejectedRequestsTest {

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

    @TestConfiguration(proxyBeanMethods = false)
    static class FailingFilter {
        @Bean
        FilterRegistrationBean<Filter> failingFilterRegistration() {
            var registration = new FilterRegistrationBean<Filter>((request, response, chain) -> {
                throw new IllegalStateException("filter-probe-text");
            });
            registration.addUrlPatterns("/api/v1/failing-filter");
            return registration;
        }
    }

    @Value("${local.server.port}")
    private int port;

    private RawHttp.Answer send(String request) {
        return RawHttp.send("localhost", port, request);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "GET /api/v1/a%2Fb HTTP/1.1",
                "GET /api/v1/a%5Cb HTTP/1.1",
                "GET /api/v1/a[b] HTTP/1.1",
                "GET /api/v1/health?x=| HTTP/1.1",
            })
    void NFR2_AC5_a_request_that_tomcat_rejects_has_the_format_and_the_header(String line) {
        assertProblem(send(RawHttp.request(line, "Host: localhost")), 400, "MALFORMED_REQUEST");
    }

    @Test
    void NFR2_AC5_a_request_without_host_that_tomcat_rejects_has_the_format_and_the_header() {
        assertProblem(send(RawHttp.request("GET /api/v1/health HTTP/1.1")), 400, "MALFORMED_REQUEST");
    }

    @Test
    void NFR2_AC5_a_rejected_request_keeps_the_correlation_id_of_nginx() {
        RawHttp.Answer answer = send(
                RawHttp.request("GET /api/v1/a%2Fb HTTP/1.1", "Host: localhost", "X-Correlation-Id: from-nginx-1234"));

        assertThat(answer.header("X-Correlation-Id")).isEqualTo("from-nginx-1234");
    }

    @Test
    void NFR2_AC3_a_query_that_cannot_be_read_is_malformed_and_not_logged(CapturedOutput output) {
        RawHttp.Answer answer = send(RawHttp.request("GET /api/v1/health?x=secret%zz HTTP/1.1", "Host: localhost"));

        assertProblem(answer, 400, "MALFORMED_REQUEST");
        assertThat(output.getAll()).doesNotContain("Unexpected error", "secret");
    }

    @Test
    void NFR2_AC3_a_multipart_body_without_boundary_is_malformed_and_not_logged(CapturedOutput output) {
        RawHttp.Answer answer = send(RawHttp.request(
                "POST /api/v1/health HTTP/1.1",
                "Host: localhost",
                "Content-Type: multipart/form-data",
                "Content-Length: 0"));

        assertProblem(answer, 400, "MALFORMED_REQUEST");
        assertThat(output.getAll()).doesNotContain("Unexpected error");
    }

    @Test
    void NFR2_AC3_a_form_body_is_not_read(CapturedOutput output) {
        String request = RawHttp.request(
                        "PUT /api/v1/nothing HTTP/1.1",
                        "Host: localhost",
                        "Authorization: " + Tokens.agentA(),
                        "Content-Type: application/x-www-form-urlencoded",
                        "Content-Length: 5")
                + "x=%zz";

        assertProblem(send(request), 404, "NOT_FOUND");
        assertThat(output.getAll()).doesNotContain("Unexpected error");
    }

    @Test
    void NFR2_AC4_a_failing_filter_gives_an_internal_error_and_one_log_entry(CapturedOutput output) {
        RawHttp.Answer answer = send(RawHttp.request(
                "GET /api/v1/failing-filter HTTP/1.1", "Host: localhost", "Authorization: " + Tokens.agentA()));

        assertProblem(answer, 500, "INTERNAL_ERROR");
        assertThat(answer.body()).doesNotContain("filter-probe-text", "IllegalStateException");
        String id = answer.header("X-Correlation-Id");
        Stream<String> errors = output.getAll().lines().filter(line -> line.contains("\"level\":\"ERROR\""));
        assertThat(errors.toList()).singleElement().asString().contains(id, "filter-probe-text");
    }

    private static void assertProblem(RawHttp.Answer answer, int status, String code) {
        assertThat(answer.status()).as(answer.body()).isEqualTo(status);
        assertThat(answer.header("Content-Type")).startsWith("application/problem+json");
        assertThat(answer.header("Cache-Control")).isEqualTo("no-store");
        JsonNode problem = answer.json();
        assertThat(problem.path("code").asString()).isEqualTo(code);
        assertThat(problem.path("status").asInt()).isEqualTo(status);
        assertThat(problem.path("params").isObject()).isTrue();
        assertThat(problem.path("correlationId").asString()).isNotBlank().isEqualTo(answer.header("X-Correlation-Id"));
    }
}
