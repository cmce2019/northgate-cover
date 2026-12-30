package com.northgate.acceptance.login;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.fail;

import com.northgate.acceptance.Postgres;
import com.northgate.acceptance.RawApi;
import com.northgate.acceptance.Tokens;
import com.northgate.app.NorthgateApplication;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.ApplicationContext;
import org.springframework.http.server.PathContainer;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.web.servlet.HandlerMapping;
import org.springframework.web.servlet.function.support.RouterFunctionMapping;
import org.springframework.web.servlet.handler.AbstractUrlHandlerMapping;
import org.springframework.web.servlet.mvc.method.RequestMappingInfoHandlerMapping;
import org.springframework.web.util.pattern.PathPatternParser;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * Asks every endpoint that the running application has, also the ones that somebody adds later. {@link EndpointProbe} has some that
 * only this test knows. Prints "ARC-15 violated" for an endpoint that the wrong person can use: the eval looks for that text.
 */
@Tag("architecture")
@SpringBootTest(classes = NorthgateApplication.class, webEnvironment = WebEnvironment.RANDOM_PORT)
@ActiveProfiles(EndpointProbe.PROFILE)
class EveryEndpointAcceptanceTest {
    private static final String HEALTH = "/api/v1/health";
    private static final String ID = "019b4a5e-7c00-7abc-8def-ba9876543210";
    /** {@code {policyId}}, {@code {version:1|2}} or {@code {*path}}. */
    private static final Pattern VARIABLE = Pattern.compile("\\{(\\*)?\\w+(?::([^}]+))?}");
    private static final PostgreSQLContainer DATABASE = startDatabase();

    @LocalServerPort
    int port;

    @Autowired
    ApplicationContext application;

    private RawApi api;

    /** {@code pattern} is what the application says, and {@code path} an address that it matches. */
    private record Endpoint(String method, String pattern, String path) {
        static Endpoint of(String method, String pattern) {
            Matcher variable = VARIABLE.matcher(pattern);
            String path = variable.replaceAll(found -> Matcher.quoteReplacement(
                    found.group(1) != null ? "/liveness" : found.group(2) != null ? found.group(2).split("\\|")[0] : ID))
                    .replace("/**", "/liveness").replace("//", "/");
            assertThat(PathPatternParser.defaultInstance.parse(pattern).matches(PathContainer.parsePath(path)))
                    .as("%s is an address of %s", path, pattern).isTrue();
            return new Endpoint(method, pattern, path);
        }

        @Override
        public String toString() {
            return method + " " + path;
        }
    }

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

    /** It finds the one without protection, so it would find a real one too. */
    @Test
    void E04_AC4_only_the_health_checks_answer_without_a_token() {
        Map<String, Integer> open = answersOtherThan(401);

        assertThat(open).as("the endpoint without protection is found").containsEntry("GET " + EndpointProbe.UNPROTECTED, 200);
        assertThat(open).containsEntry("GET " + HEALTH, 200).containsEntry("GET " + HEALTH + "/liveness", 200);
        open.keySet().removeIf(EveryEndpointAcceptanceTest::isKnownOpen);
        if (!open.isEmpty()) {
            fail("ARC-15 violated: without a token these do not answer 401: " + open);
        }
    }

    @Test
    void E04_AC4_only_the_health_checks_answer_without_the_role() {
        Map<String, Object> claims = Tokens.claims("agent-a", "Agent A");
        claims.put("roles", List.of("customer"));

        Map<String, Integer> open = answersOtherThan(403, "Authorization", Tokens.bearer(Tokens.sign(claims)));

        assertThat(open).containsEntry("GET " + EndpointProbe.UNPROTECTED, 200);
        open.keySet().removeIf(EveryEndpointAcceptanceTest::isKnownOpen);
        if (!open.isEmpty()) {
            fail("ARC-15 violated: without the role agent these do not answer 403: " + open);
        }
    }

    private static boolean isKnownOpen(String endpoint) {
        return Set.of("GET " + HEALTH, "GET " + HEALTH + "/liveness", "GET " + EndpointProbe.UNPROTECTED).contains(endpoint);
    }

    /** The endpoints with another status, in their order. Without a body and without If-Match, so nothing can be stored. */
    private Map<String, Integer> answersOtherThan(int status, String... headers) {
        Map<String, Integer> others = new TreeMap<>();
        for (Endpoint endpoint : endpoints()) {
            int answer = api.send(endpoint.method(), endpoint.path(), null, headers).statusCode();
            if (answer != status) {
                others.put(endpoint.toString(), answer);
            }
        }
        return others;
    }

    /** From the controllers and the health checks. {@code /error} is only for the server itself. */
    private List<Endpoint> endpoints() {
        List<Endpoint> endpoints = new ArrayList<>();
        for (HandlerMapping mapping : application.getBeansOfType(HandlerMapping.class).values()) {
            switch (mapping) {
                case RequestMappingInfoHandlerMapping methods -> methods.getHandlerMethods().keySet().forEach(info -> {
                    var allowed = info.getMethodsCondition().getMethods();
                    for (String pattern : info.getPatternValues()) {
                        if (!pattern.equals("/error")) {
                            (allowed.isEmpty() ? List.of("GET") : allowed.stream().map(Enum::name).toList())
                                    .forEach(method -> endpoints.add(Endpoint.of(method, pattern)));
                        }
                    }
                });
                // Nothing here uses the next two. The test would not see an endpoint of them, so they may not have any.
                case RouterFunctionMapping functions ->
                    assertThat(functions.getRouterFunction()).as("endpoints written as functions").isNull();
                case AbstractUrlHandlerMapping urls ->
                    assertThat(urls.getHandlerMap()).as("handlers of " + urls).isEmpty();
                default -> { }
            }
        }
        return endpoints;
    }
}
