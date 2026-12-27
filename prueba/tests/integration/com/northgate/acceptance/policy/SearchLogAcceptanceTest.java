package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.PolicyClient.body;
import static com.northgate.acceptance.policy.PolicyClient.fieldsAndCodes;
import static com.northgate.acceptance.policy.PolicyClient.problem;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.RequestLines;
import com.northgate.app.NorthgateApplication;
import java.net.http.HttpResponse;
import java.util.UUID;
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

/**
 * Only the part of S06_AC2 about the API alone. The whole criterion, with the logs of Nginx and PostgreSQL, is in
 * {@code prueba/tests/e2e/tests/errors/own-copy-logs.ts}.
 */
@SpringBootTest(
        classes = {NorthgateApplication.class, PolicyClock.Replacement.class},
        webEnvironment = WebEnvironment.RANDOM_PORT)
@ExtendWith(OutputCaptureExtension.class)
class SearchLogAcceptanceTest {

    private static final PolicyDatabase DATABASE = new PolicyDatabase();

    @LocalServerPort
    int port;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        DATABASE.properties().forEach((name, value) -> registry.add(name, () -> value));
    }

    @Test
    void S06_AC2_the_text_of_a_search_is_in_no_line_of_the_api(CapturedOutput output) throws Exception {
        PolicyClient api = new PolicyClient(port);
        // Letters, numbers and hyphens, so no log can write them in another form.
        String found = "marker-found-" + UUID.randomUUID();
        String wrong = "marker-wrong-" + UUID.randomUUID();
        String policy = api.issued(api.retailQuote(found, "2026-12-23")).path("id").asString();

        HttpResponse<String> valid = api.get("/api/v1/policies?q=" + found);
        HttpResponse<String> rejected = api.get("/api/v1/policies?q=" + wrong + "&size=101");

        assertThat(valid.statusCode()).as(valid.body()).isEqualTo(200);
        assertThat(body(valid).path("items").valueStream().map(item -> item.path("id").asString())).containsExactly(policy);
        assertThat(fieldsAndCodes(problem(rejected, 400, "VALIDATION_FAILED"))).containsExactly("size OUT_OF_RANGE");
        // Without these lines, an empty log would pass.
        assertRequestLine(RequestLines.onlyOne(output, valid, () -> api.get("/api/v1/reference-data")), 200);
        assertRequestLine(RequestLines.onlyOne(output, rejected, () -> api.get("/api/v1/reference-data")), 400);
        assertThat(output.getAll().lines().filter(line -> line.contains(found) || line.contains(wrong))).isEmpty();
    }

    private static void assertRequestLine(JsonNode line, int status) {
        assertThat(line.path("status").asInt()).isEqualTo(status);
        assertThat(line.path("route").asString("")).isEqualTo("/api/v1/policies");
    }
}
