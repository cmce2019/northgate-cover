package com.northgate.acceptance.policy;

import static com.northgate.acceptance.RawApi.ok;
import static com.northgate.acceptance.RawApi.problem;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.KeyServer;
import com.northgate.acceptance.KeyServer.Mode;
import com.northgate.acceptance.RawApi;
import com.northgate.acceptance.Tokens;
import com.northgate.app.NorthgateApplication;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.function.Consumer;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.ConfigurableApplicationContext;

/**
 * The API when the login server does not give its keys. Each test starts an API with a key server of its own. The same with a real
 * Keycloak, its new keys included, is in {@code errors/own-copy.spec.ts}.
 */
@ExtendWith(OutputCaptureExtension.class)
class KeysOfTheLoginAcceptanceTest {

    private static final String AGENT = Tokens.bearer("5f0c6a52-0d1e-4c57-9a37-6d1c1b0a0001", "Alba Marsh");
    private static final Duration LIMIT = Duration.ofSeconds(5);

    private static PolicyDatabase database;

    @BeforeAll
    static void startDatabase() {
        database = new PolicyDatabase();
    }

    @AfterAll
    static void stopDatabase() {
        if (database != null) {
            database.close();
        }
    }

    /** What the login server does. A stopped one refuses the connection, a frozen one accepts it and says nothing. */
    enum Fault {
        STOPPED(KeyServer::stop, KeyServer::startAgain),
        FROZEN(keys -> keys.becomes(Mode.FREEZES), keys -> keys.becomes(Mode.ANSWERS)),
        FAILING(keys -> keys.becomes(Mode.FAILS), keys -> keys.becomes(Mode.ANSWERS));

        private final Consumer<KeyServer> begins;
        private final Consumer<KeyServer> ends;

        Fault(Consumer<KeyServer> begins, Consumer<KeyServer> ends) {
            this.begins = begins;
            this.ends = ends;
        }
    }

    @ParameterizedTest
    @EnumSource(Fault.class)
    void E04_AC8_without_the_keys_it_starts_answers_503_in_5_seconds_and_works_again_by_itself(Fault fault, CapturedOutput output) {
        try (var keys = new KeyServer()) {
            fault.begins.accept(keys);
            // It starts, although nobody gives it the keys.
            try (var running = start(keys)) {
                var api = new RawApi(running.getEnvironment().getProperty("local.server.port", Integer.class));
                // More than one: the second must not find something that the first left.
                for (int i = 0; i < 2; i++) {
                    long start = System.nanoTime();
                    HttpResponse<String> response = api.get("/api/v1/agent", "Authorization", AGENT);
                    Duration time = Duration.ofNanos(System.nanoTime() - start);

                    problem(response, 503, "SERVICE_UNAVAILABLE");
                    assertThat(time).isLessThan(LIMIT);
                    assertThat(response.headers().firstValue("WWW-Authenticate")).isEmpty();
                }
                problem(api.send("POST", "/api/v1/quotes", "{}", "Authorization", AGENT), 503, "SERVICE_UNAVAILABLE");
                for (String path : new String[] {"/api/v1/health", "/api/v1/health/liveness", "/api/v1/health/readiness"}) {
                    ok(api.get(path), 200);
                }
                // Nothing to check, so no key is needed.
                problem(api.get("/api/v1/agent"), 401, "UNAUTHENTICATED");

                fault.ends.accept(keys);

                ok(api.get("/api/v1/agent", "Authorization", AGENT), 200);
            }
        }
        assertThat(output.getAll().contains("eyJ")).as("a line has something like a token").isFalse();
    }

    @ParameterizedTest
    @EnumSource(Fault.class)
    void E04_AC8_with_the_keys_already_read_tokens_work_without_the_login_server(Fault fault) {
        try (var keys = new KeyServer(); var running = start(keys)) {
            var api = new RawApi(running.getEnvironment().getProperty("local.server.port", Integer.class));
            ok(api.get("/api/v1/agent", "Authorization", AGENT), 200);
            fault.begins.accept(keys);

            // Also the first token of another agent, which the API has not seen before.
            for (String agent : new String[] {AGENT, Tokens.bearer("another-agent", "Another Agent")}) {
                ok(api.get("/api/v1/agent", "Authorization", agent), 200);
            }
            // Signed with a key that it knows, and wrong for another reason.
            var claims = Tokens.claims("agent-a", "Agent A");
            claims.put("aud", "account");
            problem(api.get("/api/v1/agent", "Authorization", Tokens.bearer(Tokens.sign(claims))), 401, "UNAUTHENTICATED");
        }
    }

    private static ConfigurableApplicationContext start(KeyServer keys) {
        return new SpringApplicationBuilder(NorthgateApplication.class, PolicyClock.Replacement.class)
                .run(Stream.concat(Stream.of("--server.port=0", "--OIDC_JWK_SET_URI=" + keys.url()),
                        database.properties().entrySet().stream()
                                .map(property -> "--" + property.getKey() + "=" + property.getValue())).toArray(String[]::new));
    }
}
