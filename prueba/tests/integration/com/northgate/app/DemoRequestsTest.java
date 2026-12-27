package com.northgate.app;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

/** The requests of the demo data against a server that answers what the test says. */
class DemoRequestsTest {

    private record Answer(int status, String body) {}

    private final List<String> received = new CopyOnWriteArrayList<>();
    private final Map<String, Answer> answers = new ConcurrentHashMap<>();
    private HttpServer server;

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), 0), 0);
        server.createContext("/", exchange -> {
            String request =
                    exchange.getRequestMethod() + " " + exchange.getRequestURI().getPath();
            received.add(request);
            exchange.getRequestBody().readAllBytes();
            Answer answer = answers.getOrDefault(request, new Answer(404, "{\"code\":\"NOT_FOUND\"}"));
            byte[] body = answer.body().getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(answer.status(), body.length);
            exchange.getResponseBody().write(body);
            exchange.close();
        });
        server.start();
        answers.put("GET /base/quotes", new Answer(200, "{\"totalItems\":0}"));
        answers.put("POST /base/quotes", new Answer(201, "{\"id\":\"q1\",\"status\":\"READY\"}"));
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    @Test
    void S09_AC4_an_answer_with_an_error_stops_it_with_the_code_and_nothing_is_sent_after_it() {
        answers.put("POST /base/policies", new Answer(422, "{\"code\":\"QUOTE_EXPIRED\"}"));

        assertThatThrownBy(() -> requests().add())
                .hasMessageContaining("422")
                .hasMessageContaining("/base/policies")
                .hasMessageContaining("QUOTE_EXPIRED");

        assertThat(received).containsExactly("GET /base/quotes", "POST /base/quotes", "POST /base/policies");
    }

    @Test
    void S09_AC4_with_a_quote_already_nothing_is_sent_after_the_question() {
        answers.put("GET /base/quotes", new Answer(200, "{\"totalItems\":1}"));

        assertThat(requests().add()).as("added").isFalse();

        assertThat(received).containsExactly("GET /base/quotes");
    }

    private DemoRequests requests() {
        URI api = URI.create("http://127.0.0.1:" + server.getAddress().getPort() + "/base");
        var tokens = Map.of(DemoPolicies.Agent.ALBA, "first", DemoPolicies.Agent.BRUNO, "second");
        return new DemoRequests(api, tokens, LocalDate.of(2027, 1, 15), day -> {});
    }
}
