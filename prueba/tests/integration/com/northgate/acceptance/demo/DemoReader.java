package com.northgate.acceptance.demo;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Tokens;
import com.northgate.app.NorthgateApplication;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The application that serves agents, on the database that the command filled, and what one agent sees in it. */
final class DemoReader implements AutoCloseable {

    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final HttpClient HTTP = HttpClient.newHttpClient();

    final ConfigurableApplicationContext context;
    private final int port;

    private DemoReader(SpringApplicationBuilder application, DemoDatabase database) {
        context = application.run(database.arguments("--server.port=0"));
        port = context.getEnvironment().getProperty("local.server.port", Integer.class);
    }

    /** As it is, with nothing of the tests. */
    static DemoReader ordinary(DemoDatabase database) {
        return new DemoReader(new SpringApplicationBuilder(NorthgateApplication.class), database);
    }

    /** The same, on a day that the test chooses. */
    static DemoReader withMovedClock(DemoDatabase database) {
        return new DemoReader(new SpringApplicationBuilder(NorthgateApplication.class, ReplacedClock.class), database);
    }

    void setTime(Instant now) {
        context.getBean(MovedClock.class).now = now;
    }

    /** The complete list, which has fewer rows than the largest page. */
    List<JsonNode> list(String path) {
        JsonNode page = get(path + "?size=100");
        assertThat(page.path("totalPages").asInt()).as("pages of 100 rows").isLessThan(2);
        return page.path("items").valueStream().toList();
    }

    /** Each quote or policy as its page gets it, by the name of its business. */
    Map<String, JsonNode> details(String path) {
        return list(path).stream().map(row -> get(path + "/" + row.path("id").asString()))
                .collect(Collectors.toMap(row -> row.path("businessName").asString(), Function.identity()));
    }

    JsonNode get(String path) {
        return send(request(path).GET(), 200);
    }

    void createQuote(String name, String startDate) {
        send(request("/quotes").header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(JSON.writeValueAsString(
                Map.of("businessName", name, "businessType", "OFFICE", "insuredValue", "10000.00", "startDate", startDate)))), 201);
    }

    private HttpRequest.Builder request(String path) {
        return HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/v1" + path)).timeout(Duration.ofSeconds(20))
                .header("Authorization", Tokens.agentA());
    }

    private static JsonNode send(HttpRequest.Builder request, int status) {
        HttpResponse<String> response = HTTP.sendAsync(request.build(), HttpResponse.BodyHandlers.ofString()).join();
        assertThat(response.statusCode()).as(response.body()).isEqualTo(status);
        return JSON.readTree(response.body());
    }

    @Override
    public void close() {
        context.close();
    }

    /** A clock that only moves when a test moves it. */
    static final class MovedClock extends Clock {

        private volatile Instant now = Instant.EPOCH;

        @Override
        public Instant instant() {
            return now;
        }

        @Override
        public ZoneId getZone() {
            return ZoneOffset.UTC;
        }

        @Override
        public Clock withZone(ZoneId zone) {
            return Clock.fixed(now, zone);
        }
    }

    /** Not a {@code @Configuration}: the application scans com.northgate and must not find it in other tests. */
    static class ReplacedClock {

        @Bean
        @Primary
        MovedClock movedClock() {
            return new MovedClock();
        }
    }
}
