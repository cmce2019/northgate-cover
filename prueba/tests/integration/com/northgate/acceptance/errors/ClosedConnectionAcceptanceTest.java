package com.northgate.acceptance.errors;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.Network;
import org.testcontainers.images.builder.Transferable;
import org.testcontainers.utility.DockerImageName;
import org.testcontainers.utility.MountableFile;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The real configuration of Nginx in its image, in front of a fake API that closes every connection without an answer. */
class ClosedConnectionAcceptanceTest {

    // Maven runs the tests in prueba/src/backend.
    private static final Path FRONTEND = Path.of("../frontend");
    private static final String CLOSING_API = "server { listen 8080; location / { return 444; } }";

    private static Network network;
    private static GenericContainer<?> api;
    private static GenericContainer<?> nginx;

    @BeforeAll
    @SuppressWarnings("resource") // closed in stop()
    static void start() throws IOException {
        network = Network.newNetwork();
        api = new GenericContainer<>(image()).withNetwork(network).withNetworkAliases("api")
                .withCopyToContainer(Transferable.of(CLOSING_API), "/etc/nginx/conf.d/default.conf")
                .withExposedPorts(8080);
        api.start();
        nginx = new GenericContainer<>(image()).withNetwork(network).withExposedPorts(8080);
        // Each file of the configuration in the place that the Dockerfile gives it: one can include another.
        for (String line : Files.readAllLines(FRONTEND.resolve("Dockerfile"))) {
            if (line.startsWith("COPY nginx/")) {
                String[] copy = line.split(" ");
                nginx.withCopyFileToContainer(MountableFile.forHostPath(FRONTEND.resolve(copy[1])), copy[2]);
            }
        }
        nginx.start();
    }

    @AfterAll
    static void stop() {
        nginx.stop();
        api.stop();
        network.close();
    }

    @ParameterizedTest
    @ValueSource(strings = {"GET", "POST"})
    void S13_AC7_a_closed_connection_is_service_unavailable_at_once(String method) throws Exception {
        URI address = URI.create("http://" + nginx.getHost() + ":" + nginx.getMappedPort(8080) + "/api/v1/health");
        HttpRequest request = HttpRequest.newBuilder(address)
                .method(method, HttpRequest.BodyPublishers.noBody())
                // The limit of the criterion: a slower answer fails the test.
                .timeout(Duration.ofSeconds(1))
                .build();

        HttpResponse<String> response;
        try (HttpClient client = HttpClient.newHttpClient()) {
            response = client.send(request, HttpResponse.BodyHandlers.ofString());
        }

        assertThat(response.statusCode()).as(response.body()).isEqualTo(503);
        assertThat(response.headers().allValues("Content-Type")).containsExactly("application/problem+json");
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        JsonNode problem = JsonMapper.builder().build().readTree(response.body());
        assertThat(problem.path("code").asString()).isEqualTo("SERVICE_UNAVAILABLE");
        assertThat(problem.path("status").asInt()).isEqualTo(503);
        assertThat(response.headers().allValues("X-Correlation-Id"))
                .containsExactly(problem.path("correlationId").asString());
        assertThat(closedByTheApi(method)).as("the request reached the fake API").isTrue();
    }

    /** Its access log. Without this, a name that Nginx cannot find would give the same answer. */
    private static boolean closedByTheApi(String method) throws InterruptedException {
        long limit = System.nanoTime() + Duration.ofSeconds(10).toNanos();
        String line = "\"" + method + " /api/v1/health HTTP/1.1\" 444";
        while (!api.getLogs().contains(line) && System.nanoTime() < limit) {
            Thread.sleep(50);
        }
        return api.getLogs().contains(line);
    }

    private static DockerImageName image() throws IOException {
        String from = Files.readAllLines(FRONTEND.resolve("Dockerfile")).stream()
                .filter(line -> line.startsWith("FROM ") && line.contains("nginx")).findFirst().orElseThrow();
        return DockerImageName.parse(from.split(" ")[1]);
    }
}
