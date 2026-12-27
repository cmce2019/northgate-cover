package com.northgate.app;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.KeyServer;
import com.northgate.acceptance.Postgres;
import com.northgate.acceptance.RawApi;
import com.northgate.acceptance.Tokens;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.stream.Stream;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * The reading of the keys of the login server where one request at a time shows nothing: several at once, and a token with
 * a key that the API does not know.
 */
class LoginKeysTest {

    private static final PostgreSQLContainer DATABASE = Postgres.create();
    private static final int AT_ONCE = 10;
    private static final Duration LIMIT = Duration.ofSeconds(5);
    private static final String AGENT_ADDRESS = "/api/v1/agent";

    @BeforeAll
    static void startDatabase() {
        DATABASE.start();
    }

    private record Answer(int status, Duration time) {}

    /** Says nothing, or sends a byte now and then without end. */
    @ParameterizedTest
    @EnumSource(names = {"FREEZES", "DRIPS"})
    void E04_AC8_E29_AC2_ten_requests_at_once_without_keys_each_get_503_within_5_seconds(KeyServer.Mode mode)
            throws Exception {
        try (var keys = new KeyServer()) {
            keys.becomes(mode);
            try (var running = start(keys);
                    var senders = Executors.newVirtualThreadPerTaskExecutor()) {
                var api = api(running);
                var together = new CompletableFuture<Void>();
                List<Future<Answer>> sent = new ArrayList<>();
                for (int i = 0; i < AT_ONCE; i++) {
                    sent.add(senders.submit(() -> {
                        together.join();
                        long start = System.nanoTime();
                        int status = api.get(AGENT_ADDRESS, "Authorization", Tokens.agentA())
                                .statusCode();
                        return new Answer(status, Duration.ofNanos(System.nanoTime() - start));
                    }));
                }

                together.complete(null);

                for (Future<Answer> future : sent) {
                    Answer answer = future.get();
                    assertThat(answer.status()).isEqualTo(503);
                    assertThat(answer.time()).isLessThan(LIMIT);
                }
            }
        }
    }

    @Test
    void E04_AC8_an_unknown_key_is_503_while_the_key_server_is_stopped_and_401_when_it_answers_again() {
        String unknown = Tokens.bearer(Tokens.signWithUnknownKey(Tokens.claims("agent-a", "Agent A")));
        try (var keys = new KeyServer();
                var running = start(keys)) {
            var api = api(running);
            assertThat(api.get(AGENT_ADDRESS, "Authorization", Tokens.agentA()).statusCode())
                    .isEqualTo(200);
            keys.stop();

            RawApi.problem(api.get(AGENT_ADDRESS, "Authorization", unknown), 503, "SERVICE_UNAVAILABLE");
            assertThat(api.get(AGENT_ADDRESS, "Authorization", Tokens.agentA()).statusCode())
                    .isEqualTo(200);

            keys.startAgain();

            RawApi.problem(api.get(AGENT_ADDRESS, "Authorization", unknown), 401, "UNAUTHENTICATED");
        }
    }

    private static RawApi api(ConfigurableApplicationContext running) {
        return new RawApi(running.getEnvironment().getRequiredProperty("local.server.port", Integer.class));
    }

    private static ConfigurableApplicationContext start(KeyServer keys) {
        return new SpringApplicationBuilder(NorthgateApplication.class)
                .run(Stream.of(
                                "--server.port=0",
                                "--OIDC_JWK_SET_URI=" + keys.url(),
                                "--spring.datasource.url=" + DATABASE.getJdbcUrl(),
                                "--spring.datasource.username=" + DATABASE.getUsername(),
                                "--spring.datasource.password=" + DATABASE.getPassword())
                        .toArray(String[]::new));
    }
}
