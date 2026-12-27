package com.northgate.acceptance.policy;

import static com.northgate.acceptance.RawApi.ok;
import static com.northgate.acceptance.RawApi.problem;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.KeyServer;
import com.northgate.acceptance.KeyServer.Mode;
import com.northgate.acceptance.RawApi;
import com.northgate.acceptance.RequestLines;
import com.northgate.acceptance.Tokens;
import com.northgate.app.NorthgateApplication;
import java.net.http.HttpResponse;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;
import java.util.stream.IntStream;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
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

    /**
     * What the login server does. A stopped one refuses the connection, a frozen one accepts it and says nothing, and a dripping one
     * sends a byte now and then without end. One whose address nobody finds is in {@link KeysWithoutAddressAcceptanceTest}.
     */
    enum Fault {
        STOPPED(KeyServer::stop, KeyServer::startAgain),
        FROZEN(keys -> keys.becomes(Mode.FREEZES), keys -> keys.becomes(Mode.ANSWERS)),
        FAILING(keys -> keys.becomes(Mode.FAILS), keys -> keys.becomes(Mode.ANSWERS)),
        DRIPPING(keys -> keys.becomes(Mode.DRIPS), keys -> keys.becomes(Mode.ANSWERS));

        private final Consumer<KeyServer> begins;
        private final Consumer<KeyServer> ends;

        Fault(Consumer<KeyServer> begins, Consumer<KeyServer> ends) {
            this.begins = begins;
            this.ends = ends;
        }
    }

    @ParameterizedTest
    @EnumSource(Fault.class)
    void E04_AC8_E29_AC1_E29_AC3_S09_AC7_without_the_keys_it_starts_answers_503_in_5_seconds_and_works_again_by_itself(
            Fault fault, CapturedOutput output) {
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
                    expectTheReasonOnce(fault, output, response);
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

    /** S09_AC7. The API writes this line before it answers. A person who has only the log must see what was not available, and why. */
    private static void expectTheReasonOnce(Fault fault, CapturedOutput output, HttpResponse<String> response) {
        List<String> lines = RequestLines.withLevel(output, response, "WARN").stream().map(line -> line.path("message").asString())
                .filter(message -> message.startsWith("Service unavailable")).toList();
        String what = "Service unavailable (org.springframework.security.authentication.AuthenticationServiceException): ";
        assertThat(lines).hasSize(1);
        assertThat(lines.getFirst()).startsWith(what).doesNotEndWith("null");
        if (fault == Fault.DRIPPING) {
            assertThat(lines).containsExactly(what + "java.io.IOException: The keys of the login server did not arrive within PT3S");
        }
    }

    @ParameterizedTest
    @EnumSource(Fault.class)
    void E04_AC8_E29_AC3_with_the_keys_already_read_tokens_work_without_the_login_server(Fault fault) {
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

    @Test
    void E29_AC1_a_reading_without_end_is_given_up_after_3_seconds_and_its_connection_is_closed() throws Exception {
        try (var keys = new KeyServer(); var senders = Executors.newVirtualThreadPerTaskExecutor()) {
            keys.becomes(Mode.DRIPS);
            try (var running = start(keys)) {
                Future<Answer> sent = senders.submit(() -> timed(api(running), "/api/v1/agent", "Authorization", AGENT));
                await(() -> keys.dripping() == 1, Duration.ofSeconds(10), "the API reads the keys");

                Answer answer = sent.get();

                problem(answer.response(), 503, "SERVICE_UNAVAILABLE");
                // Not earlier either: a login server that needs 2 s in total is slow, not broken. A clock may be a little early.
                assertThat(answer.time()).isBetween(Duration.ofMillis(2_900), LIMIT);
                // Without this every try would leave a connection and a thread behind.
                await(() -> keys.dripping() == 0, Duration.ofSeconds(5), "the API closes the connection that it gave up");
            }
        }
    }

    @Test
    void E29_AC2_ten_requests_at_once_each_get_503_in_5_seconds_and_meanwhile_the_health_check_is_200() throws Exception {
        try (var keys = new KeyServer(); var senders = Executors.newVirtualThreadPerTaskExecutor()) {
            keys.becomes(Mode.DRIPS);
            try (var running = start(keys)) {
                var api = api(running);
                List<Future<Answer>> sent = IntStream.range(0, 10)
                        .mapToObj(i -> senders.submit(() -> timed(api, "/api/v1/agent", "Authorization", AGENT))).toList();
                await(() -> keys.dripping() > 0, Duration.ofSeconds(10), "the API reads the keys");

                Answer health = timed(api, "/api/v1/health");

                assertThat(sent).as("the requests still wait after the health check").anyMatch(request -> !request.isDone());
                ok(health.response(), 200);
                assertThat(health.time()).isLessThan(LIMIT);
                for (Future<Answer> request : sent) {
                    Answer answer = request.get();
                    problem(answer.response(), 503, "SERVICE_UNAVAILABLE");
                    assertThat(answer.time()).isLessThan(LIMIT);
                }
            }
        }
    }

    @Test
    void E29_AC3_with_the_keys_already_read_known_tokens_get_their_answer_while_a_new_reading_hangs() throws Exception {
        String unknown = Tokens.bearer(Tokens.signWithUnknownKey(Tokens.claims("agent-a", "Agent A")));
        try (var keys = new KeyServer(); var senders = Executors.newVirtualThreadPerTaskExecutor(); var running = start(keys)) {
            var api = api(running);
            ok(api.get("/api/v1/agent", "Authorization", AGENT), 200);
            keys.becomes(Mode.DRIPS);
            // Only a key that the API does not know makes it read them again.
            Future<Answer> hanging = senders.submit(() -> timed(api, "/api/v1/agent", "Authorization", unknown));
            await(() -> keys.dripping() == 1, Duration.ofSeconds(10), "the API reads the keys again");

            Answer known = timed(api, "/api/v1/agent", "Authorization", AGENT);

            assertThat(hanging.isDone()).as("the reading still hangs after the known token").isFalse();
            ok(known.response(), 200);
            ok(api.get("/api/v1/health"), 200);
            Answer given = hanging.get();
            problem(given.response(), 503, "SERVICE_UNAVAILABLE");
            assertThat(given.time()).isLessThan(LIMIT);

            keys.becomes(Mode.ANSWERS);

            // It has read the keys again: only now it can say that this one is of nobody.
            problem(api.get("/api/v1/agent", "Authorization", unknown), 401, "UNAUTHENTICATED");
            ok(api.get("/api/v1/agent", "Authorization", AGENT), 200);
        }
    }

    @ParameterizedTest
    @ValueSource(ints = {2, 10})
    void E33_AC1_without_keys_requests_at_once_all_get_200_from_one_slow_reading(int requests) throws Exception {
        try (var keys = new KeyServer(); var running = start(keys)) {
            keys.becomes(Mode.SLOW);

            List<Answer> answers = atOnce(api(running), requests, AGENT);

            for (Answer answer : answers) {
                ok(answer.response(), 200);
                assertThat(answer.time()).isLessThan(LIMIT);
            }
            expectThatOneWaitedForTheSlowReading(answers);
            assertThat(keys.readings()).as("readings of the keys").isEqualTo(1);
        }
    }

    @Test
    void E33_AC1_with_old_keys_ten_requests_at_once_with_a_new_key_all_get_200_from_one_slow_reading() throws Exception {
        String old = Tokens.bearer(Tokens.signWithOldKey(Tokens.claims("agent-a", "Agent A")));
        try (var keys = new KeyServer(); var running = start(keys)) {
            var api = api(running);
            keys.becomes(Mode.HAS_OLD_KEY);
            ok(api.get("/api/v1/agent", "Authorization", old), 200);
            assertThat(keys.readings()).as("readings of the old keys").isEqualTo(1);
            keys.becomes(Mode.SLOW);

            List<Answer> answers = atOnce(api, 10, AGENT);

            for (Answer answer : answers) {
                ok(answer.response(), 200);
                assertThat(answer.time()).isLessThan(LIMIT);
            }
            expectThatOneWaitedForTheSlowReading(answers);
            assertThat(keys.readings()).as("readings of the old keys and of the new ones").isEqualTo(2);
        }
    }

    @Test
    void E33_AC2_without_keys_a_token_with_a_key_of_nobody_gets_401_after_one_slow_reading() {
        String unknown = Tokens.bearer(Tokens.signWithUnknownKey(Tokens.claims("agent-a", "Agent A")));
        try (var keys = new KeyServer(); var running = start(keys)) {
            var api = api(running);
            keys.becomes(Mode.SLOW);

            Answer answer = timed(api, "/api/v1/agent", "Authorization", unknown);

            problem(answer.response(), 401, "UNAUTHENTICATED");
            expectThatOneWaitedForTheSlowReading(List.of(answer));
            assertThat(keys.readings()).as("readings of the keys").isEqualTo(1);
            // That reading gave the keys: a good token needs no other one.
            ok(api.get("/api/v1/agent", "Authorization", AGENT), 200);
            assertThat(keys.readings()).as("readings of the keys, after a good token").isEqualTo(1);
        }
    }

    /**
     * How many of them joined the reading is not counted here, because on a busy machine the last one may come after it, and then it
     * rightly reads again.
     */
    @Test
    void E33_AC1_E33_AC2_without_keys_ten_requests_at_once_with_a_key_of_nobody_all_get_401() throws Exception {
        String unknown = Tokens.bearer(Tokens.signWithUnknownKey(Tokens.claims("agent-a", "Agent A")));
        try (var keys = new KeyServer(); var running = start(keys)) {
            keys.becomes(Mode.SLOW);

            List<Answer> answers = atOnce(api(running), 10, unknown);

            for (Answer answer : answers) {
                problem(answer.response(), 401, "UNAUTHENTICATED");
                assertThat(answer.time()).isLessThan(LIMIT);
            }
            expectThatOneWaitedForTheSlowReading(answers);
        }
    }

    /** Without this a key server that is not slow would make every test of a slow one pass. A clock may be a little early. */
    private static void expectThatOneWaitedForTheSlowReading(List<Answer> answers) {
        assertThat(answers).as("one answer needed the 1.5 s of the login server")
                .anyMatch(answer -> answer.time().compareTo(Duration.ofMillis(1_400)) > 0);
    }

    private static List<Answer> atOnce(RawApi api, int requests, String authorization) throws Exception {
        try (var senders = Executors.newVirtualThreadPerTaskExecutor()) {
            List<Future<Answer>> sent = IntStream.range(0, requests)
                    .mapToObj(i -> senders.submit(() -> timed(api, "/api/v1/agent", "Authorization", authorization))).toList();
            List<Answer> answers = new ArrayList<>();
            for (Future<Answer> request : sent) {
                answers.add(request.get());
            }
            return answers;
        }
    }

    private record Answer(HttpResponse<String> response, Duration time) {}

    private static Answer timed(RawApi api, String path, String... headers) {
        long start = System.nanoTime();
        HttpResponse<String> response = api.get(path, headers);
        return new Answer(response, Duration.ofNanos(System.nanoTime() - start));
    }

    private static void await(BooleanSupplier state, Duration limit, String what) throws InterruptedException {
        long end = System.nanoTime() + limit.toNanos();
        while (!state.getAsBoolean()) {
            assertThat(System.nanoTime()).as("%s, within %s", what, limit).isLessThan(end);
            Thread.sleep(20);
        }
    }

    private static RawApi api(ConfigurableApplicationContext running) {
        return new RawApi(running.getEnvironment().getRequiredProperty("local.server.port", Integer.class));
    }

    private static ConfigurableApplicationContext start(KeyServer keys) {
        return new SpringApplicationBuilder(NorthgateApplication.class, PolicyClock.Replacement.class)
                .run(Stream.concat(Stream.of("--server.port=0", "--OIDC_JWK_SET_URI=" + keys.url()),
                        database.properties().entrySet().stream()
                                .map(property -> "--" + property.getKey() + "=" + property.getValue())).toArray(String[]::new));
    }
}
