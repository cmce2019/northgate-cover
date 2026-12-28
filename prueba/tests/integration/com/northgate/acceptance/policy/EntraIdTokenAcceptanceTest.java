package com.northgate.acceptance.policy;

import static com.northgate.acceptance.RawApi.JSON;
import static com.northgate.acceptance.RawApi.ok;
import static com.northgate.acceptance.RawApi.problem;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.RawApi;
import com.northgate.acceptance.RequestLines;
import com.northgate.acceptance.Tokens;
import com.northgate.app.NorthgateApplication;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.Consumer;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/**
 * The API with the three variables that Terraform gives it in Azure, and with tokens in the form of version 2.0 of Entra ID. All
 * IDs, the name and the address are invented. E13 changes no Java code, so this passes also without it: it protects what the
 * backend already does. It does not show that Azure gives such a token: a person sees that (E13_AC6).
 */
@SpringBootTest(
        classes = {NorthgateApplication.class, PolicyClock.Replacement.class},
        webEnvironment = WebEnvironment.RANDOM_PORT)
@ExtendWith(OutputCaptureExtension.class)
class EntraIdTokenAcceptanceTest {

    private static final String TENANT = "00000000-0000-0000-0000-00000000000a";
    private static final String API = "00000000-0000-0000-0000-00000000000b";
    private static final String PAGE = "00000000-0000-0000-0000-00000000000c";
    private static final String ISSUER = "https://login.microsoftonline.com/" + TENANT + "/v2.0";

    /** Not a UUID: Entra ID makes another one for each application. */
    private static final String SUBJECT = "Zx3-invented_subject-of-the-tests_0123456789A";
    private static final String NAME = "Tessa Example";
    private static final String ADDRESS = "tessa.address@example.com";
    /** The start is enough: a log could cut the rest. */
    private static final String START_OF_THE_ADDRESS = "tessa.address";

    private static final PolicyDatabase DATABASE = new PolicyDatabase();
    private static final HttpServer KEYS = publishKeysWithoutAlgorithm();

    @LocalServerPort
    int port;

    private RawApi api;

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        DATABASE.properties().forEach((name, value) -> registry.add(name, () -> value));
        registry.add("OIDC_ISSUER_URI", () -> ISSUER);
        registry.add("OIDC_AUDIENCE", () -> API);
        registry.add("OIDC_JWK_SET_URI", () -> "http://127.0.0.1:" + KEYS.getAddress().getPort() + "/" + TENANT + "/discovery/v2.0/keys");
    }

    @AfterAll
    static void stop() {
        KEYS.stop(0);
        DATABASE.close();
    }

    @BeforeEach
    void start() {
        api = new RawApi(port);
    }

    @Test
    void E13_AC11_an_agent_of_Entra_ID_issues_endorses_and_cancels_and_no_answer_log_or_row_has_the_address(CapturedOutput output)
            throws InterruptedException {
        String agent = bearer(claims -> {});
        List<HttpResponse<String>> answers = new ArrayList<>();

        answers.add(api.get("/api/v1/agent", "Authorization", agent));
        assertThat(ok(answers.getLast(), 200)).isEqualTo(JSON.valueToTree(Map.of("id", SUBJECT, "name", NAME)));

        answers.add(post(agent, "/api/v1/quotes", null, """
                {"businessName": "Entra Shop", "businessType": "RETAIL_SHOP", "insuredValue": "300000.00", "startDate": "2026-12-23"}
                """));
        String quote = ok(answers.getLast(), 201).path("id").asString();
        answers.add(post(agent, "/api/v1/policies", null, "{\"quoteId\": \"" + quote + "\"}"));
        JsonNode issued = ok(answers.getLast(), 201);
        String policy = "/api/v1/policies/" + issued.path("id").asString();
        answers.add(post(agent, policy + "/endorsements", "\"0\"",
                "{\"insuredValue\": \"600000.00\", \"effectiveDate\": \"2027-06-24\", \"reason\": \"New stock\"}"));
        ok(answers.getLast(), 200);
        answers.add(post(agent, policy + "/cancellation", "\"1\"", "{\"effectiveDate\": \"2027-06-06\", \"reason\": \"Shop closed\"}"));
        ok(answers.getLast(), 200);

        answers.add(api.get(policy, "Authorization", agent));
        JsonNode movements = ok(answers.getLast(), 200).path("movements");
        assertThat(movements.valueStream().map(movement -> movement.path("amount").asString()).toList())
                .containsExactlyInAnyOrder("630.00", "376.96", "-376.96", "-345.21");
        // Errors too: one of the fields, one of a rule, and one for an address that does not exist.
        answers.add(post(agent, "/api/v1/quotes", null, "{}"));
        problem(answers.getLast(), 400, "VALIDATION_FAILED");
        answers.add(post(agent, policy + "/cancellation", "\"2\"", "{\"effectiveDate\": \"2027-06-06\", \"reason\": \"Again\"}"));
        assertThat(answers.getLast().statusCode()).isBetween(400, 499);
        answers.add(api.get("/api/v1/nothing", "Authorization", agent));
        assertThat(answers.getLast().statusCode()).isEqualTo(404);

        for (HttpResponse<String> answer : answers) {
            assertThat(answer.body() + answer.headers().map()).doesNotContain(START_OF_THE_ADDRESS);
        }
        // The ID of the token is in the log and in the rows, so they are the places where the address would be.
        JsonNode line = RequestLines.onlyOne(output, answers.get(3), () -> api.get("/api/v1/agent", "Authorization", agent));
        assertThat(line.path("agentId").asString("")).isEqualTo(SUBJECT);
        assertThat(output.getAll()).doesNotContain(START_OF_THE_ADDRESS);
        String rows = rowsOfEveryTable();
        assertThat(rows).contains(SUBJECT, NAME).doesNotContain(START_OF_THE_ADDRESS);
        assertThat(DATABASE.log()).doesNotContain(START_OF_THE_ADDRESS);
    }

    static Stream<Consumer<Map<String, Object>>> withoutTheRole() {
        // Entra ID leaves the claim out when a person has no role. The scope and the groups are no role.
        return Stream.of(
                claims -> claims.remove("roles"),
                claims -> claims.put("roles", List.of("reader")),
                claims -> {
                    claims.remove("roles");
                    claims.put("scp", "access agent");
                    claims.put("groups", List.of("agent"));
                    claims.put("wids", List.of("agent"));
                });
    }

    @ParameterizedTest
    @MethodSource("withoutTheRole")
    void E13_AC11_a_person_without_the_role_gets_403_and_stores_nothing(Consumer<Map<String, Object>> change, CapturedOutput output)
            throws InterruptedException {
        String before = rowsOfEveryTable();
        String person = bearer(change);
        String body = """
                {"businessName": "No Role", "businessType": "RETAIL_SHOP", "insuredValue": "300000.00", "startDate": "2026-12-23"}
                """;

        HttpResponse<String> read = api.get("/api/v1/agent", "Authorization", person);
        HttpResponse<String> save = post(person, "/api/v1/quotes", null, body);

        for (HttpResponse<String> answer : List.of(read, save)) {
            problem(answer, 403, "FORBIDDEN");
            assertThat(answer.body() + answer.headers().map()).doesNotContain(START_OF_THE_ADDRESS);
        }
        RequestLines.onlyOne(output, save, () -> api.get("/api/v1/agent", "Authorization", person));
        assertThat(output.getAll()).doesNotContain(START_OF_THE_ADDRESS);
        assertThat(rowsOfEveryTable()).isEqualTo(before);

        // The same person with the role, so nothing else was refused.
        ok(post(bearer(claims -> {}), "/api/v1/quotes", null, body), 201);
        assertThat(rowsOfEveryTable()).isNotEqualTo(before);
    }

    static Stream<Consumer<Map<String, Object>>> ofAnotherLogin() {
        return Stream.of(
                // Another tenant, whose keys are the same in the real service.
                claims -> claims.put("iss", ISSUER.replace(TENANT, "00000000-0000-0000-0000-00000000000d")),
                // Version 1.0 of the same tenant.
                claims -> claims.put("iss", "https://sts.windows.net/" + TENANT + "/"),
                claims -> claims.put("iss", ISSUER.replace("/v2.0", "")),
                claims -> claims.put("aud", "api://" + API),
                // The ID token of the page.
                claims -> claims.put("aud", PAGE),
                claims -> claims.put("aud", "northgate-api"),
                claims -> claims.put("iss", Tokens.ISSUER));
    }

    @ParameterizedTest
    @MethodSource("ofAnotherLogin")
    void E13_AC11_a_token_of_another_issuer_or_for_another_audience_gets_401(Consumer<Map<String, Object>> change) {
        problem(api.get("/api/v1/agent", "Authorization", bearer(change)), 401, "UNAUTHENTICATED");

        ok(api.get("/api/v1/agent", "Authorization", bearer(claims -> {})), 200);
    }

    private HttpResponse<String> post(String agent, String path, String ifMatch, String body) {
        List<String> headers = new ArrayList<>(List.of("Authorization", agent, "Idempotency-Key", PolicyClient.newKey()));
        if (ifMatch != null) {
            headers.addAll(List.of("If-Match", ifMatch));
        }
        return api.send("POST", path, body, headers.toArray(String[]::new));
    }

    /** An access token of version 2.0 for a person, with the claims that the documentation lists, which lives 76 minutes. */
    private static String bearer(Consumer<Map<String, Object>> change) {
        long now = Instant.now().getEpochSecond();
        Map<String, Object> claims = new LinkedHashMap<>();
        claims.put("aud", API);
        claims.put("iss", ISSUER);
        claims.put("iat", now - 300);
        claims.put("nbf", now - 300);
        claims.put("exp", now - 300 + 76 * 60);
        claims.put("azp", PAGE);
        claims.put("azpacr", "0");
        claims.put("name", NAME);
        claims.put("oid", "00000000-0000-0000-0000-00000000000e");
        claims.put("preferred_username", ADDRESS);
        claims.put("roles", List.of("agent"));
        claims.put("scp", "access");
        claims.put("sub", SUBJECT);
        claims.put("tid", TENANT);
        claims.put("uti", "invented");
        claims.put("ver", "2.0");
        change.accept(claims);
        return Tokens.bearer(Tokens.sign(claims));
    }

    /** Every row of every table, each one as a text. */
    private static String rowsOfEveryTable() {
        var all = new StringBuilder();
        for (Map<String, String> table : DATABASE.query("select tablename from pg_tables where schemaname = 'public' order by 1")) {
            DATABASE.query("select t::text as row from \"" + table.get("tablename") + "\" t order by 1")
                    .forEach(row -> all.append(table.get("tablename")).append(row.get("row")).append('\n'));
        }
        return all.toString();
    }

    /** The keys of {@link Tokens} as Entra ID publishes them: without {@code alg}, which Keycloak writes. */
    private static HttpServer publishKeysWithoutAlgorithm() {
        try {
            Tokens.publish();
            String keys = HttpClient.newHttpClient().send(HttpRequest.newBuilder(URI.create(System.getProperty("OIDC_JWK_SET_URI"))).build(),
                    HttpResponse.BodyHandlers.ofString()).body();
            JsonNode set = JSON.readTree(keys);
            set.path("keys").valueStream().forEach(key -> ((ObjectNode) key).remove("alg"));
            byte[] body = JSON.writeValueAsString(set).getBytes(StandardCharsets.UTF_8);
            HttpServer server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
            server.createContext("/" + TENANT + "/discovery/v2.0/keys", exchange -> {
                try (exchange) {
                    exchange.getResponseHeaders().set("Content-Type", "application/json");
                    exchange.sendResponseHeaders(200, body.length);
                    exchange.getResponseBody().write(body);
                }
            });
            server.start();
            return server;
        } catch (IOException e) {
            throw new java.io.UncheckedIOException(e);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }
}
