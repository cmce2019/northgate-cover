package com.northgate.acceptance;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.http.HttpResponse;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.springframework.boot.test.system.CapturedOutput;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/**
 * The transaction lines (S15) that the running API writes on the console. The API writes them before the answer, so
 * they are all there when a response arrives, and nothing has to wait.
 */
public final class TransactionLines {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    /** Every field of the story, except the duration. Each one that is not expected must be absent, not null. */
    private static final List<String> FIELDS = List.of("event", "operation", "outcome", "transaction", "agentId",
            "correlationId", "quoteId", "policyId", "movementIds", "idempotencyKey", "errorCode", "replayed");

    private TransactionLines() {}

    /** The lines of one request, in the order in which they were written. */
    public static List<JsonNode> of(CapturedOutput output, HttpResponse<String> response) {
        return with(output, "correlationId", correlationId(response));
    }

    /** The lines in which a field has this value, of all requests. */
    public static List<JsonNode> with(CapturedOutput output, String field, String value) {
        return all(output).filter(line -> value.equals(line.path(field).asString(""))).toList();
    }

    /** The only line of a request. */
    public static JsonNode onlyOne(CapturedOutput output, HttpResponse<String> response) {
        List<JsonNode> lines = of(output, response);
        assertThat(lines).as("transaction lines with correlationId %s", correlationId(response)).hasSize(1);
        return lines.getFirst();
    }

    /**
     * Checks the level and all the fields of the story, with their types.
     *
     * @param others the fields that only some lines have
     */
    public static void assertLine(JsonNode line, HttpResponse<String> response, String agentId, String level,
            String operation, String outcome, int transaction, Map<String, ?> others) {
        Map<String, Object> expected = new HashMap<>(others);
        expected.putAll(Map.of("event", "transaction", "operation", operation, "outcome", outcome,
                "transaction", transaction, "agentId", agentId, "correlationId", correlationId(response)));
        Map<String, JsonNode> actual = new HashMap<>();
        FIELDS.stream().filter(line::has).forEach(field -> actual.put(field, line.get(field)));

        assertThat((JsonNode) JSON.valueToTree(actual)).as("fields of %s", line)
                .isEqualTo(JSON.readTree(JSON.writeValueAsString(expected)));
        assertThat(line.at("/log/level").asString(line.path("log.level").asString(""))).as("level of %s", line)
                .isEqualTo(level);
        assertThat(line.path("durationMs").isIntegralNumber()).as("durationMs is a whole number in %s", line).isTrue();
        assertThat(line.path("durationMs").asLong()).isNotNegative();
    }

    public static String correlationId(HttpResponse<String> response) {
        List<String> values = response.headers().allValues("X-Correlation-Id");
        assertThat(values).hasSize(1);
        return values.getFirst();
    }

    private static Stream<JsonNode> all(CapturedOutput output) {
        // Only complete lines: another thread can be writing the last one now.
        String text = output.getOut();
        return text.substring(0, text.lastIndexOf('\n') + 1).lines()
                .filter(line -> line.startsWith("{") && line.contains("transaction"))
                .map(JSON::readTree)
                .filter(line -> "transaction".equals(line.path("event").asString("")));
    }
}
