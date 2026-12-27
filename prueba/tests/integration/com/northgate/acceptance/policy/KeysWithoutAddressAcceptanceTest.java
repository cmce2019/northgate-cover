package com.northgate.acceptance.policy;

import static com.northgate.acceptance.RawApi.ok;
import static com.northgate.acceptance.RawApi.problem;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.KeyServer;
import com.northgate.acceptance.RawApi;
import com.northgate.acceptance.Tokens;
import com.northgate.app.NorthgateApplication;
import java.io.File;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpResponse;
import java.net.spi.InetAddressResolverProvider;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.Duration;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * The fault of the first run on GitHub: nobody finds the address of the login server, and the search alone takes 5 s. The API runs in a
 * JVM of its own, because the way to find addresses is one for a whole JVM.
 */
class KeysWithoutAddressAcceptanceTest {

    private static final String AGENT = Tokens.bearer("5f0c6a52-0d1e-4c57-9a37-6d1c1b0a0001", "Alba Marsh");
    private static final Duration LIMIT = Duration.ofSeconds(5);
    private static final Pattern STARTED = Pattern.compile("Tomcat started on port (\\d+)");

    @TempDir
    private Path folder;

    private record Answer(HttpResponse<String> response, Duration time) {}

    @Test
    void E29_AC1_E29_AC2_E29_AC3_while_nobody_finds_the_address_it_answers_503_in_5_seconds_and_works_again_by_itself() throws Exception {
        Path dnsAnswers = folder.resolve("dns-answers");
        try (var database = new PolicyDatabase(); var keys = new KeyServer(); var senders = Executors.newVirtualThreadPerTaskExecutor()) {
            Process running = start(database, keys, dnsAnswers);
            try {
                var api = new RawApi(portOf(running));
                ok(firstHealth(api, running), 200);

                List<Future<Answer>> sent = IntStream.range(0, 10).mapToObj(i -> senders.submit(() -> asAgent(api))).toList();
                ok(api.get("/api/v1/health"), 200);
                for (Future<Answer> request : sent) {
                    expectNoKeys(request.get());
                }
                // The search that was given up may still go on.
                expectNoKeys(asAgent(api));
                ok(api.get("/api/v1/health"), 200);

                Files.createFile(dnsAnswers);

                long end = System.nanoTime() + Duration.ofSeconds(30).toNanos();
                HttpResponse<String> response = asAgent(api).response();
                while (response.statusCode() != 200 && System.nanoTime() < end) {
                    Thread.sleep(200);
                    response = asAgent(api).response();
                }
                assertThat(ok(response, 200).path("name").asString()).isEqualTo("Alba Marsh");
            } finally {
                running.destroyForcibly().waitFor(10, TimeUnit.SECONDS);
            }
        }
    }

    /** Tomcat answers a moment before the application is ready, and until then the health check is 503. */
    private static HttpResponse<String> firstHealth(RawApi api, Process running) throws InterruptedException {
        long end = System.nanoTime() + Duration.ofSeconds(60).toNanos();
        HttpResponse<String> response = api.get("/api/v1/health");
        while (response.statusCode() == 503 && running.isAlive() && System.nanoTime() < end) {
            Thread.sleep(200);
            response = api.get("/api/v1/health");
        }
        return response;
    }

    private static Answer asAgent(RawApi api) {
        long start = System.nanoTime();
        HttpResponse<String> response = api.get("/api/v1/agent", "Authorization", AGENT);
        return new Answer(response, Duration.ofNanos(System.nanoTime() - start));
    }

    private static void expectNoKeys(Answer answer) {
        problem(answer.response(), 503, "SERVICE_UNAVAILABLE");
        assertThat(answer.time()).isLessThan(LIMIT);
    }

    private Process start(PolicyDatabase database, KeyServer keys, Path dnsAnswers) throws IOException {
        Path services = Files.createDirectories(folder.resolve("classes/META-INF/services"));
        Files.writeString(services.resolve(InetAddressResolverProvider.class.getName()), SilentDns.class.getName());
        var api = new ProcessBuilder(
                Path.of(System.getProperty("java.home"), "bin", "java").toString(),
                "-D" + SilentDns.ANSWERS + "=" + dnsAnswers,
                "-cp", folder.resolve("classes") + File.pathSeparator + System.getProperty("java.class.path"),
                NorthgateApplication.class.getName());
        api.environment().putAll(database.properties().entrySet().stream().collect(Collectors.toMap(
                property -> property.getKey().toUpperCase(Locale.ROOT).replace('.', '_'), Map.Entry::getValue)));
        api.environment().put("SERVER_PORT", "0");
        api.environment().put("SERVER_ADDRESS", "127.0.0.1");
        api.environment().put("OIDC_JWK_SET_URI", "http://" + SilentDns.NAME + ":" + URI.create(keys.url()).getPort() + "/certs");
        return api.redirectErrorStream(true).redirectOutput(log().toFile()).start();
    }

    private Path log() {
        return folder.resolve("api.log");
    }

    private int portOf(Process running) throws Exception {
        long end = System.nanoTime() + Duration.ofSeconds(90).toNanos();
        while (true) {
            String log = Files.readString(log());
            Matcher started = STARTED.matcher(log);
            if (started.find()) {
                return Integer.parseInt(started.group(1));
            }
            assertThat(running.isAlive() && System.nanoTime() < end).as("the API starts. Its log:%n%s", log).isTrue();
            Thread.sleep(100);
        }
    }
}
