package com.northgate.acceptance.version;

import static com.northgate.acceptance.RawApi.ok;
import static com.northgate.acceptance.RawApi.problem;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Postgres;
import com.northgate.acceptance.RawApi;
import com.northgate.acceptance.RequestLines;
import com.northgate.acceptance.Tokens;
import com.northgate.app.NorthgateApplication;
import com.northgate.app.version.ApiVersions;
import java.net.http.HttpResponse;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.bean.override.convention.TestBean;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** The day after somebody adds a version 2 of one endpoint. {@link VersionProbe} has it, and the application stays as it is. */
@SpringBootTest(classes = NorthgateApplication.class, webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles(VersionProbe.PROFILE)
@ExtendWith(OutputCaptureExtension.class)
class TwoVersionsAcceptanceTest {

    private static final String AGENT = Tokens.agentA();
    private static final PostgreSQLContainer DATABASE = startDatabase();

    @LocalServerPort
    int port;

    private RawApi api;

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

    @BeforeEach
    void start() {
        api = new RawApi(port);
    }

    @TestBean
    ApiVersions versions;

    static ApiVersions versions() {
        return new ApiVersions(List.of("1", "2"));
    }

    @Test
    void S36_AC3_each_version_of_an_endpoint_answers_with_its_own_method() {
        assertThat(ok(get("/api/v1/version-probe/changed/7"), 200).asString()).isEqualTo("first");
        assertThat(ok(get("/api/v2/version-probe/changed/7"), 200).asString()).isEqualTo("second");
    }

    /** No copy of a controller: the other endpoints stay in version 1, and do not exist in version 2. */
    @ParameterizedTest
    @CsvSource({"GET, /version-probe/unchanged, 200", "POST, /version-probe/unchanged, 200", "GET, /policies, 200", "GET, /quotes, 200",
        "GET, /reference-data, 200", "GET, /agent, 200", "POST, /quotes, 400", "POST, /policies, 400"})
    void S36_AC3_an_endpoint_without_a_version_2_exists_only_in_version_1(String method, String path, int status) {
        assertThat(send(method, "/api/v1" + path).statusCode()).isEqualTo(status);

        problem(send(method, "/api/v2" + path), 404, "NOT_FOUND");
    }

    @Test
    void S36_AC4_a_version_that_is_not_in_the_list_is_not_found() {
        assertThat(get("/api/v2/version-probe/changed/7").statusCode()).isEqualTo(200);

        problem(get("/api/v3/version-probe/changed/7"), 404, "NOT_FOUND");
        problem(get("/api/v12/version-probe/changed/7"), 404, "NOT_FOUND");
    }

    /** The log says which version somebody uses, and never the list or a value of the address. */
    @Test
    void S36_AC1_the_route_in_the_log_has_the_number_of_the_request(CapturedOutput output) throws InterruptedException {
        for (String number : List.of("1", "2")) {
            HttpResponse<String> response = get("/api/v" + number + "/version-probe/changed/7");

            assertThat(RequestLines.onlyOne(output, response, () -> get("/api/v1/agent")).path("route").asString())
                    .isEqualTo("/api/v" + number + "/version-probe/changed/{id}");
        }
    }

    /** {@code probe} is where the API has its version. Nothing may read it as one, or ask for one. */
    @Test
    void S36_AC1_an_address_outside_the_api_needs_no_version() {
        assertThat(ok(get("/outside/probe"), 200).asString()).isEqualTo("outside");
    }

    /** {@code %76} is a v. Without a version of its own, such an address would get the newest method. */
    @ParameterizedTest
    @ValueSource(strings = {"/api/%761/version-probe/changed/7", "/api/%762/version-probe/changed/7", "/%61pi/v3/version-probe/changed/7"})
    void S36_AC4_an_encoded_address_never_gets_another_version(String path) {
        assertThat(ok(get("/api/v1/version-probe/changed/7"), 200).asString()).isEqualTo("first");

        problem(get(path), 404, "NOT_FOUND");
    }

    private HttpResponse<String> get(String path) {
        return send("GET", path);
    }

    /** Without a body, so nothing can be stored. */
    private HttpResponse<String> send(String method, String path) {
        return api.send(method, path, null, "Authorization", AGENT);
    }
}
