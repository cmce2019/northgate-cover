package com.northgate.acceptance.errors;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Postgres;
import com.northgate.acceptance.RequestLines;
import com.northgate.acceptance.Tokens;
import com.northgate.app.NorthgateApplication;
import jakarta.servlet.Filter;
import jakarta.servlet.ServletException;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.List;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.postgresql.PostgreSQLContainer;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The lines of a request that fails unexpectedly, in a controller of {@link ErrorProbe} and in a filter. */
@SpringBootTest(
        classes = {NorthgateApplication.class, UnexpectedErrorLogAcceptanceTest.FailingFilter.class},
        webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles(ErrorProbe.PROFILE)
@ExtendWith(OutputCaptureExtension.class)
class UnexpectedErrorLogAcceptanceTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final HttpClient HTTP = HttpClient.newHttpClient();
    private static final PostgreSQLContainer DATABASE = startDatabase();

    @LocalServerPort
    int port;

    /** Not a {@code @Configuration}: the application scans com.northgate and must not find it in other tests. */
    static class FailingFilter {

        @Bean
        FilterRegistrationBean<Filter> filterThatFails() {
            var registration = new FilterRegistrationBean<Filter>((request, response, chain) -> {
                throw new ServletException("outer-filter-text", new IllegalStateException("cause in the filter"));
            });
            registration.addUrlPatterns("/api/v1/filter-that-fails");
            return registration;
        }
    }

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

    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
            /api/v1/error-probe/failures/unexpected | select secret_column from policy
            /api/v1/filter-that-fails               | cause in the filter
            """)
    void S14_AC3_an_unexpected_error_has_one_entry_with_the_cause_and_one_request_line(
            String path, String cause, CapturedOutput output) throws Exception {
        HttpResponse<String> response = get(path);

        assertThat(response.statusCode()).as(response.body()).isEqualTo(500);
        assertThat(JSON.readTree(response.body()).path("code").asString()).isEqualTo("INTERNAL_ERROR");
        JsonNode line = RequestLines.onlyOne(output, response, () -> get("/api/v1/reference-data"));
        assertThat(RequestLines.level(line)).isEqualTo("WARN");
        assertThat(line.path("status").isIntegralNumber()).as("status is a number in %s", line).isTrue();
        assertThat(line.path("status").asInt()).isEqualTo(500);
        assertThat(line.path("errorCode").asString("")).isEqualTo("INTERNAL_ERROR");
        List<JsonNode> errors = RequestLines.withLevel(output, response, "ERROR");
        assertThat(errors).hasSize(1);
        assertThat(errors.getFirst().toString()).contains(cause);
    }

    private HttpResponse<String> get(String path) {
        try {
            HttpRequest request = Tokens.asAgentA(HttpRequest.newBuilder(URI.create("http://localhost:" + port + path))).GET().build();
            return HTTP.send(request, HttpResponse.BodyHandlers.ofString());
        } catch (IOException e) {
            throw new AssertionError("The API did not answer", e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new AssertionError("Interrupted", e);
        }
    }
}
