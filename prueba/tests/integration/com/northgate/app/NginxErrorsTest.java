package com.northgate.app;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.io.UncheckedIOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.function.Predicate;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.Network;
import org.testcontainers.containers.output.OutputFrame;
import org.testcontainers.images.builder.Transferable;
import org.testcontainers.utility.DockerImageName;
import org.testcontainers.utility.MountableFile;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** The configuration of Nginx in its image, in front of a fake API that answers with the Host header it received. */
class NginxErrorsTest {

    private static final Path FRONTEND = Path.of("../frontend");
    /** It is Keycloak too, and marks its cookie as Keycloak does. */
    private static final String FAKE_API = """
            server {
                listen 8080;
                location / {
                    add_header Set-Cookie "session=1; Path=/; Secure; SameSite=None";
                    return 200 "host=$http_host";
                }
            }
            """;

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private static Network network;
    private static GenericContainer<?> api;
    private static GenericContainer<?> nginx;

    @BeforeAll
    @SuppressWarnings("resource") // closed in stop()
    static void start() {
        network = Network.newNetwork();
        api = new GenericContainer<>(image())
                .withNetwork(network)
                .withNetworkAliases("api", "keycloak")
                .withCopyToContainer(Transferable.of(FAKE_API), "/etc/nginx/conf.d/default.conf")
                .withExposedPorts(8080);
        api.start();
        nginx = new GenericContainer<>(image()).withNetwork(network).withExposedPorts(8080);
        // Each file of the configuration in the place that the Dockerfile gives it: one can include another.
        for (String line : dockerfile()) {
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

    private static DockerImageName image() {
        String from = dockerfile().stream()
                .filter(line -> line.startsWith("FROM ") && line.contains("nginx"))
                .findFirst()
                .orElseThrow();
        return DockerImageName.parse(from.split(" ")[1]);
    }

    private static List<String> dockerfile() {
        try {
            return Files.readAllLines(FRONTEND.resolve("Dockerfile"));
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

    /**
     * Safari keeps no cookie marked {@code Secure} at {@code http://localhost}, where nothing goes over a network.
     * Keycloak itself cannot prove that the mark stays elsewhere: it marks none at another address without HTTPS.
     */
    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
            localhost                  | session=1; Path=/; SameSite=Lax
            localhost:8080             | session=1; Path=/; SameSite=Lax
            cover.example.com          | session=1; Path=/; Secure; SameSite=Lax
            localhost.example.com      | session=1; Path=/; Secure; SameSite=Lax
            """)
    void E19_AC1_only_at_localhost_a_cookie_of_the_login_loses_its_secure_mark(String host, String cookie) {
        String line = "GET /auth/realms/northgate/protocol/openid-connect/auth HTTP/1.1";

        RawHttp.Answer answer = send(RawHttp.request(line, "Host: " + host));

        assertThat(answer.status()).as(answer.body()).isEqualTo(200);
        assertThat(answer.header("Set-Cookie")).isEqualTo(cookie);
    }

    /**
     * {@code é} is sent as one byte, which is not UTF-8 and so cannot be in a line of JSON as it is. Nginx keeps no
     * address at all when it cannot decode one.
     */
    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
            GET /api/v1/%zz?q=secret HTTP/1.1     | 400 | unreadable
            GET /api/v1/a%00b?q=secret HTTP/1.1   | 400 | unreadable
            GET /api?q=secret HTTP/1.1            | 404 | /api
            TRACE /api/v1/health HTTP/1.1         | 405 | /api/v1/health
            GET /api/v1/é?q=secret HTTP/1.1       | 200 | unreadable
            GET /api/v1/a"b\\c?q=secret HTTP/1.1   | 200 | /api/v1/a"b\\c
            GET /api/v1/healthy?q=secret HTTP/1.1 | 200 | /api/v1/healthy
            """)
    void S14_AC5_an_unusual_request_has_one_line_of_valid_json_without_its_query(String line, int status, String path)
            throws InterruptedException {
        RawHttp.Answer answer = send(RawHttp.request(line, "Host: localhost", "Referer: http://cover.test/?q=secret"));

        assertThat(answer.status()).as(answer.body()).isEqualTo(status);
        List<JsonNode> lines = requestLinesUntil(written -> written.stream()
                .anyMatch(entry -> entry.path("path").asString().equals(path)
                        && entry.path("status").asInt() == status));
        assertThat(lines).allSatisfy(entry -> {
            assertThat(entry.path("event").asString()).isEqualTo("request");
            assertThat(entry.path("service.name").asString()).isEqualTo("nginx");
            assertThat(entry.path("correlationId").asString()).isNotBlank();
            assertThat(entry.path("status").isIntegralNumber()).isTrue();
            assertThat(entry.toString()).doesNotContain("secret");
        });
    }

    @Test
    void S14_AC5_a_health_check_with_200_has_no_line() throws InterruptedException {
        send(RawHttp.request("GET /api/v1/health?q=1 HTTP/1.1", "Host: localhost"));
        send(RawHttp.request("GET /api/v1/after-health HTTP/1.1", "Host: localhost"));

        List<JsonNode> lines = requestLinesUntil(written ->
                written.stream().anyMatch(entry -> entry.path("path").asString().equals("/api/v1/after-health")));

        assertThat(lines)
                .noneMatch(entry -> entry.path("path").asString().equals("/api/v1/health")
                        && entry.path("status").asInt() == 200);
    }

    @Test
    void S14_AC4_the_error_log_has_no_request() throws InterruptedException {
        // More than the limit, so Nginx would write each rejected request into its error log.
        for (int i = 0; i < 200; i++) {
            send(RawHttp.request("GET /api/v1/limit?q=secret HTTP/1.1", "Host: localhost"));
        }
        requestLinesUntil(written ->
                written.stream().anyMatch(entry -> entry.path("status").asInt() == 429));

        assertThat(nginx.getLogs()).doesNotContain("secret", "limiting requests");
    }

    /** The lines are written after the answers, so this waits until the expected one is there. */
    private static List<JsonNode> requestLinesUntil(Predicate<List<JsonNode>> complete) throws InterruptedException {
        long limit = System.nanoTime() + Duration.ofSeconds(5).toNanos();
        while (true) {
            List<JsonNode> lines = nginx.getLogs(OutputFrame.OutputType.STDOUT)
                    .lines()
                    .filter(line -> line.startsWith("{"))
                    .map(JSON::readTree)
                    .toList();
            if (complete.test(lines)) {
                return lines;
            }
            assertThat(System.nanoTime()).as("the expected line in %s", lines).isLessThan(limit);
            Thread.sleep(50);
        }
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
