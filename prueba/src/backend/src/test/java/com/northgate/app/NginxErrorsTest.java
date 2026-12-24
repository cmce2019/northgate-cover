package com.northgate.app;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.Network;
import org.testcontainers.images.builder.Transferable;
import org.testcontainers.utility.DockerImageName;
import org.testcontainers.utility.MountableFile;
import tools.jackson.databind.JsonNode;

/** The configuration of Nginx in its image, in front of a fake API that answers with the Host header it received. */
class NginxErrorsTest {

    private static final Path FRONTEND = Path.of("../frontend");
    private static final String FAKE_API = """
            server { listen 8080; location / { return 200 "host=$http_host"; } }
            """;

    private static Network network;
    private static GenericContainer<?> api;
    private static GenericContainer<?> nginx;

    @BeforeAll
    @SuppressWarnings("resource") // closed in stop()
    static void start() {
        network = Network.newNetwork();
        api = new GenericContainer<>(image())
                .withNetwork(network)
                .withNetworkAliases("api")
                .withCopyToContainer(Transferable.of(FAKE_API), "/etc/nginx/conf.d/default.conf")
                .withExposedPorts(8080);
        api.start();
        nginx = new GenericContainer<>(image())
                .withNetwork(network)
                .withCopyFileToContainer(
                        MountableFile.forHostPath(FRONTEND.resolve("nginx/default.conf")),
                        "/etc/nginx/conf.d/default.conf")
                .withExposedPorts(8080);
        nginx.start();
    }

    @AfterAll
    static void stop() {
        nginx.stop();
        api.stop();
        network.close();
    }

    private static DockerImageName image() {
        try {
            String from = Files.readAllLines(FRONTEND.resolve("Dockerfile")).stream()
                    .filter(line -> line.startsWith("FROM ") && line.contains("nginx"))
                    .findFirst()
                    .orElseThrow();
            return DockerImageName.parse(from.split(" ")[1]);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    private static RawHttp.Answer send(String request) {
        return RawHttp.send(nginx.getHost(), nginx.getMappedPort(8080), request);
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
            GET /api/v1/%zz HTTP/1.1         | 400 | MALFORMED_REQUEST
            GET /api/v1/a%00b HTTP/1.1       | 400 | MALFORMED_REQUEST
            GET /api HTTP/1.1                | 404 | NOT_FOUND
            TRACE /api/v1/health HTTP/1.1    | 405 | METHOD_NOT_ALLOWED
            GET /api/v1/health HTTP/3.0      | 400 | MALFORMED_REQUEST
            """)
    void NFR2_AC5_an_error_of_nginx_has_the_format_and_the_header(String line, int status, String code) {
        assertProblem(send(RawHttp.request(line, "Host: localhost")), status, code);
    }

    @Test
    void NFR2_AC5_a_uri_that_is_too_long_has_the_format_and_the_header() {
        String line = "GET /api/v1/" + "a".repeat(10_000) + " HTTP/1.1";

        assertProblem(send(RawHttp.request(line, "Host: localhost")), 400, "MALFORMED_REQUEST");
    }

    @Test
    void NFR2_AC5_an_unknown_transfer_encoding_has_the_format_and_the_header() {
        String request = RawHttp.request("POST /api/v1/health HTTP/1.1", "Host: localhost", "Transfer-Encoding: odd");

        assertProblem(send(request), 400, "MALFORMED_REQUEST");
    }

    @Test
    void NFR2_AC5_a_request_without_host_reaches_the_api_with_a_fixed_one() {
        RawHttp.Answer answer = send(RawHttp.request("GET /api/v1/health HTTP/1.0"));

        assertThat(answer.body()).isEqualTo("host=localhost");
    }

    @Test
    void NFR2_AC5_the_host_of_the_client_reaches_the_api() {
        RawHttp.Answer answer = send(RawHttp.request("GET /api/v1/health HTTP/1.1", "Host: cover.test:1234"));

        assertThat(answer.body()).isEqualTo("host=cover.test:1234");
    }

    private static void assertProblem(RawHttp.Answer answer, int status, String code) {
        assertThat(answer.status()).as(answer.body()).isEqualTo(status);
        assertThat(answer.header("Content-Type")).isEqualTo("application/problem+json");
        assertThat(answer.header("Cache-Control")).isEqualTo("no-store");
        JsonNode problem = answer.json();
        assertThat(problem.path("code").asString()).isEqualTo(code);
        assertThat(problem.path("status").asInt()).isEqualTo(status);
        assertThat(problem.path("correlationId").asString()).isNotBlank().isEqualTo(answer.header("X-Correlation-Id"));
    }
}
