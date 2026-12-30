package com.northgate.acceptance.policy;

import static com.northgate.acceptance.RawApi.JSON;
import static com.northgate.acceptance.RawApi.ok;
import static com.northgate.acceptance.RawApi.problem;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.RawApi;
import com.northgate.acceptance.Tokens;
import com.northgate.app.NorthgateApplication;
import java.net.http.HttpResponse;
import java.time.Instant;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;

/** Who may use the API, and who it says that they are. The clock of the application is on 23 December 2026. */
@SpringBootTest(
        classes = {NorthgateApplication.class, PolicyClock.Replacement.class},
        webEnvironment = WebEnvironment.RANDOM_PORT)
@ExtendWith(OutputCaptureExtension.class)
class AccessTokenAcceptanceTest {
    private static final String ALBA_ID = "5f0c6a52-0d1e-4c57-9a37-6d1c1b0a0001";
    private static final String BRUNO_ID = "5f0c6a52-0d1e-4c57-9a37-6d1c1b0a0002";
    private static final String ALBA = Tokens.bearer(ALBA_ID, "Alba Marsh");
    private static final String BRUNO = Tokens.bearer(BRUNO_ID, "Bruno Field");
    private static final String AUTHORIZATION = "Authorization";
    private static final String UNKNOWN_ID = "019b4a5e-7c00-7abc-8def-ba9876543210";
    private static final String TOO_LONG = "x".repeat(256);
    private static final String QUOTE = """
            {"businessName": "Token Bar", "businessType": "RESTAURANT", "insuredValue": "600000.00", "startDate": "2026-12-23"}
            """;
    /** Each one changes nothing if it is refused, and most are also wrong in another way. */
    private static final List<Request> REQUESTS = List.of(
            new Request("GET", "/api/v1/agent", null),
            new Request("GET", "/api/v1/quotes", null),
            new Request("POST", "/api/v1/quotes", QUOTE),
            new Request("POST", "/api/v1/quotes", "{\"businessName\":"),
            new Request("POST", "/api/v1/policies", "{}"),
            new Request("GET", "/api/v1/policies/not-a-uuid", null),
            // Both without If-Match, with a wrong body and with a policy that does not exist.
            new Request("POST", "/api/v1/policies/" + UNKNOWN_ID + "/endorsements/preview", "{\"insuredValue\":true}"),
            new Request("POST", "/api/v1/policies/" + UNKNOWN_ID + "/cancellation/preview", "not json"),
            new Request("DELETE", "/api/v1/quotes", null),
            new Request("OPTIONS", "/api/v1/quotes", null),
            new Request("GET", "/api/v1/nothing", null),
            new Request("POST", "/nothing", "{}"),
            new Request("GET", "/", null));
    private static final PolicyDatabase DATABASE = new PolicyDatabase();
    /** The names go to the output, never the headers. */
    private static final Map<String, String> WRONG = wrongTokens();
    private static final Map<String, String> WITHOUT_ROLE = tokensWithoutTheRole();

    @LocalServerPort
    int port;

    private RawApi api;

    private record Request(String method, String path, String body) {
        HttpResponse<String> to(RawApi api, String... headers) {
            return api.send(method, path, body, headers);
        }

        @Override
        public String toString() {
            return method + " " + path;
        }
    }

    @DynamicPropertySource
    static void properties(DynamicPropertyRegistry registry) {
        DATABASE.properties().forEach((name, value) -> registry.add(name, () -> value));
    }

    @BeforeEach
    void start() {
        api = new RawApi(port);
    }

    // E04_AC2

    /** Every one is correct in everything else. */
    private static Map<String, String> wrongTokens() {
        String valid = Tokens.sign(alba(claims -> {}));
        Map<String, String> wrong = new LinkedHashMap<>();
        wrong.put("another scheme", "Basic " + valid);
        wrong.put("only the scheme", "Bearer");
        wrong.put("a text that is no token", "Bearer nothing");
        wrong.put("without its signature", Tokens.bearer(valid.substring(0, valid.lastIndexOf('.') + 1)));
        wrong.put("ended 75 s ago", ended(75));
        wrong.put("ended a day ago", ended(86_400));
        wrong.put("without exp", signed(claims -> claims.remove("exp")));
        wrong.put("signed with another key", Tokens.bearer(Tokens.signWithAnotherKey(alba(claims -> {}))));
        wrong.put("signed with a key that nobody published", Tokens.bearer(Tokens.signWithUnknownKey(alba(claims -> {}))));
        wrong.put("changed after it was signed",
                Tokens.bearer(Tokens.withOtherClaims(valid, alba(claims -> claims.put("sub", BRUNO_ID)))));
        for (String none : List.of("none", "None", "NONE")) {
            wrong.put("alg " + none, Tokens.bearer(Tokens.unsigned(alba(claims -> {}), none)));
        }
        wrong.put("signed with the public key as a secret", Tokens.bearer(Tokens.signWithThePublicKeyAsSecret(alba(claims -> {}))));
        wrong.put("issuer of another copy", signed(claims -> claims.put("iss", Tokens.ISSUER.replace("8080", "8081"))));
        wrong.put("issuer of another realm", signed(claims -> claims.put("iss", Tokens.ISSUER.replace("northgate", "master"))));
        wrong.put("without issuer", signed(claims -> claims.remove("iss")));
        wrong.put("without audience", signed(claims -> claims.remove("aud")));
        wrong.put("audience account", signed(claims -> claims.put("aud", "account")));
        wrong.put("audience of an ID token", signed(claims -> claims.put("aud", "northgate-web")));
        wrong.put("another audience", signed(claims -> claims.put("aud", "northgate-api-2")));
        for (String claim : List.of("sub", "name")) {
            wrong.put("without " + claim, signed(claims -> claims.remove(claim)));
            wrong.put("empty " + claim, signed(claims -> claims.put(claim, "")));
            wrong.put("blank " + claim, signed(claims -> claims.put(claim, "   ")));
            wrong.put(claim + " of 256 characters", signed(claims -> claims.put(claim, TOO_LONG)));
        }
        return wrong;
    }

    static Stream<String> namesOfWrongTokens() {
        return WRONG.keySet().stream();
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("namesOfWrongTokens")
    void E04_AC2_a_wrong_token_gets_401_for_every_request_and_stores_nothing(String name) {
        String before = rowsOfEveryTable();
        for (Request request : REQUESTS) {
            assertUnauthenticated(request, request.to(api, AUTHORIZATION, WRONG.get(name)));
        }
        assertThat(rowsOfEveryTable()).isEqualTo(before);
    }

    @Test
    void E04_AC2_no_token_gets_401_for_every_request_and_stores_nothing() {
        String before = rowsOfEveryTable();
        for (Request request : REQUESTS) {
            assertUnauthenticated(request, request.to(api));
        }
        assertThat(rowsOfEveryTable()).isEqualTo(before);
    }

    // E04_AC3

    static Stream<String> namesOfTokensWithoutTheRole() {
        return WITHOUT_ROLE.keySet().stream();
    }

    private static Map<String, String> tokensWithoutTheRole() {
        Map<String, String> tokens = new LinkedHashMap<>();
        tokens.put("without roles", signed(claims -> claims.remove("roles")));
        tokens.put("with an empty list", signed(claims -> claims.put("roles", List.of())));
        tokens.put("with other roles", signed(claims -> claims.put("roles", List.of("customer", "agents", "ROLE_agent"))));
        // Where Keycloak writes the roles when nobody asks for the claim of its own.
        tokens.put("with the role only in realm_access", signed(claims -> {
            claims.remove("roles");
            claims.put("realm_access", Map.of("roles", List.of("agent")));
        }));
        tokens.put("with the role only as a scope", signed(claims -> {
            claims.remove("roles");
            claims.put("scope", "agent openid");
        }));
        return tokens;
    }

    @ParameterizedTest(name = "{0}")
    @MethodSource("namesOfTokensWithoutTheRole")
    void E04_AC3_a_valid_token_without_the_role_gets_403_for_every_request_and_stores_nothing(String name) {
        String before = rowsOfEveryTable();
        for (Request request : REQUESTS) {
            problem(request.to(api, AUTHORIZATION, WITHOUT_ROLE.get(name)), 403, "FORBIDDEN");
        }
        assertThat(rowsOfEveryTable()).isEqualTo(before);
    }

    /** In one running API: each change has the agent who sent it, in the answers and in the database. */
    @Test
    void NFR1_AC3_quotes_reviews_and_movements_have_the_agent_of_their_token() {
        JsonNode created = ok(api.send("POST", "/api/v1/quotes", QUOTE, AUTHORIZATION, ALBA), 201);
        String quote = created.path("id").asString();
        assertThat(created.path("createdBy")).isEqualTo(agent(ALBA_ID, "Alba Marsh"));
        String review = "/api/v1/quotes/" + quote + "/review";
        String approval = "{\"decision\": \"APPROVED\", \"comment\": \"Seen on site\"}";
        problem(api.send("POST", review, approval, AUTHORIZATION, ALBA), 422, "REVIEWER_IS_CREATOR");
        JsonNode reviewed = ok(api.send("POST", review, approval, AUTHORIZATION, BRUNO), 200);
        assertThat(reviewed.at("/review/reviewedBy")).isEqualTo(agent(BRUNO_ID, "Bruno Field"));
        assertThat(reviewed.path("createdBy")).isEqualTo(agent(ALBA_ID, "Alba Marsh"));

        JsonNode issued = ok(api.send("POST", "/api/v1/policies", "{\"quoteId\": \"" + quote + "\"}", AUTHORIZATION, BRUNO,
                "Idempotency-Key", newKey()), 201);
        String policy = "/api/v1/policies/" + issued.path("id").asString();
        ok(api.send("POST", policy + "/endorsements",
                "{\"insuredValue\": \"700000.00\", \"effectiveDate\": \"2027-06-24\", \"reason\": \"New stock\"}",
                AUTHORIZATION, ALBA, "Idempotency-Key", newKey(), "If-Match", "\"0\""), 200);
        JsonNode cancelled = ok(api.send("POST", policy + "/cancellation",
                "{\"effectiveDate\": \"2027-09-14\", \"reason\": \"Bar closed\"}",
                AUTHORIZATION, BRUNO, "Idempotency-Key", newKey(), "If-Match", "\"1\""), 200);

        List<JsonNode> authors = List.of(agent(BRUNO_ID, "Bruno Field"), agent(ALBA_ID, "Alba Marsh"), agent(BRUNO_ID, "Bruno Field"));
        assertThat(authorsOf(cancelled)).isEqualTo(authors);
        assertThat(authorsOf(ok(api.get(policy, AUTHORIZATION, ALBA), 200))).isEqualTo(authors);
        assertThat(DATABASE.query("""
                select recorded_by_id, recorded_by_name from premium_movement where policy_id = ?::uuid order by number
                """, issued.path("id").asString())).isEqualTo(List.of(
                Map.of("recorded_by_id", BRUNO_ID, "recorded_by_name", "Bruno Field"),
                Map.of("recorded_by_id", ALBA_ID, "recorded_by_name", "Alba Marsh"),
                Map.of("recorded_by_id", BRUNO_ID, "recorded_by_name", "Bruno Field")));
        assertThat(DATABASE.query("select created_by_id, created_by_name, reviewed_by_id, reviewed_by_name from quote where id = ?::uuid",
                quote)).isEqualTo(List.of(Map.of("created_by_id", ALBA_ID, "created_by_name", "Alba Marsh",
                "reviewed_by_id", BRUNO_ID, "reviewed_by_name", "Bruno Field")));
    }

    @Test
    void NFR1_AC3_no_field_parameter_or_header_changes_the_author() {
        String body = """
                {"businessName": "Forged Bar", "businessType": "OFFICE", "insuredValue": "300000.00", "startDate": "2026-12-23",
                 "createdBy": {"id": "%1$s", "name": "Bruno Field"}, "agentId": "%1$s", "createdById": "%1$s", "sub": "%1$s"}
                """.formatted(BRUNO_ID);
        String[] headers = {AUTHORIZATION, ALBA, "X-Agent-Id", BRUNO_ID, "X-Agent-Name", "Bruno Field", "X-User", BRUNO_ID,
            "X-Forwarded-User", BRUNO_ID, "Remote-User", BRUNO_ID, "NORTHGATE_AGENT_ID", BRUNO_ID};
        String asBruno = "?agentId=" + BRUNO_ID + "&id=" + BRUNO_ID + "&sub=" + BRUNO_ID;

        assertThat(ok(api.get("/api/v1/agent" + asBruno, headers), 200)).isEqualTo(agent(ALBA_ID, "Alba Marsh"));
        JsonNode quote = ok(api.send("POST", "/api/v1/quotes" + asBruno, body, headers), 201);
        assertThat(quote.path("createdBy")).isEqualTo(agent(ALBA_ID, "Alba Marsh"));
    }

    // Helpers

    /** The same text for each of them, which is the one of a request without a token: only the address and the ID differ. */
    private void assertUnauthenticated(Request request, HttpResponse<String> response) {
        JsonNode problem = problem(response, 401, "UNAUTHENTICATED");
        assertThat(response.headers().allValues("WWW-Authenticate")).as(request.toString()).containsExactly("Bearer");
        assertThat(problem.path("params").size()).isZero();
        assertThat(problem.path("errors").size()).isZero();
        JsonNode withoutToken = problem(api.get("/api/v1/agent"), 401, "UNAUTHENTICATED");
        for (String text : List.of("title", "detail")) {
            assertThat(problem.path(text)).as(text).isEqualTo(withoutToken.path(text));
        }
    }

    /** It was valid for five minutes, as the ones of Keycloak. */
    private static String ended(long secondsAgo) {
        long end = Instant.now().getEpochSecond() - secondsAgo;
        return signed(claims -> {
            claims.put("iat", end - 300);
            claims.put("exp", end);
        });
    }

    private static String signed(Consumer<Map<String, Object>> change) {
        return Tokens.bearer(Tokens.sign(alba(change)));
    }

    private static Map<String, Object> alba(Consumer<Map<String, Object>> change) {
        Map<String, Object> claims = Tokens.claims(ALBA_ID, "Alba Marsh");
        change.accept(claims);
        return claims;
    }

    private static JsonNode agent(String id, String name) {
        return JSON.valueToTree(Map.of("id", id, "name", name));
    }

    private static List<JsonNode> authorsOf(JsonNode policy) {
        return policy.path("movements").valueStream().map(movement -> movement.path("recordedBy")).toList();
    }

    private static String newKey() {
        return UUID.randomUUID().toString();
    }

    private static String rowsOfEveryTable() {
        return DATABASE.query("""
                select (select count(*) from quote) || ' ' || (select count(*) from policy) || ' '
                    || (select count(*) from premium_movement) || ' ' || (select count(*) from idempotency_record) as total
                """).getFirst().get("total");
    }
}
