package com.northgate.acceptance;

import static org.assertj.core.api.Assertions.assertThat;

import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.List;
import java.util.function.Supplier;
import java.util.stream.Stream;
import org.springframework.boot.test.system.CapturedOutput;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The lines that the running API writes on the console, found by the correlation ID of a response. */
public final class RequestLines {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final Duration LIMIT = Duration.ofSeconds(5);

    private RequestLines() {}

    /**
     * The only request line of a response. The API writes it after the answer. So {@code later} sends one more request,
     * and when that one has its line, a second line of the first request would be there too.
     */
    public static JsonNode onlyOne(
            CapturedOutput output, HttpResponse<String> response, Supplier<HttpResponse<String>> later)
            throws InterruptedException {
        String id = correlationId(response);
        waitForLine(output, id);
        waitForLine(output, correlationId(later.get()));
        List<JsonNode> lines = requestLines(output, id).toList();
        assertThat(lines).as("request lines with correlationId %s", id).hasSize(1);
        return lines.getFirst();
    }

    /** Every line of the API with the correlation ID and the level, also those that are not request lines. */
    public static List<JsonNode> withLevel(CapturedOutput output, HttpResponse<String> response, String level) {
        return lines(output, correlationId(response)).filter(line -> level.equals(level(line))).toList();
    }

    /** {@code log.level}, as an object in an object or as one name with a dot. */
    public static String level(JsonNode line) {
        return line.at("/log/level").asString(line.path("log.level").asString(""));
    }

    public static String correlationId(HttpResponse<String> response) {
        List<String> values = response.headers().allValues("X-Correlation-Id");
        assertThat(values).hasSize(1);
        return values.getFirst();
    }

    private static void waitForLine(CapturedOutput output, String id) throws InterruptedException {
        long limit = System.nanoTime() + LIMIT.toNanos();
        while (requestLines(output, id).findAny().isEmpty()) {
            assertThat(System.nanoTime()).as("a line with event request and correlationId %s in %s", id, LIMIT)
                    .isLessThan(limit);
            Thread.sleep(20);
        }
    }

    private static Stream<JsonNode> requestLines(CapturedOutput output, String id) {
        return lines(output, id).filter(line -> "request".equals(line.path("event").asString("")));
    }

    private static Stream<JsonNode> lines(CapturedOutput output, String id) {
        // Only complete lines: the API can be writing the last one now.
        String text = output.getOut();
        return text.substring(0, text.lastIndexOf('\n') + 1).lines()
                .filter(line -> line.startsWith("{") && line.contains(id))
                .map(JSON::readTree)
                .filter(line -> id.equals(line.path("correlationId").asString("")));
    }
}
