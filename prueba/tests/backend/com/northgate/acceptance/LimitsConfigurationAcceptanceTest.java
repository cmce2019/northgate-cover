package com.northgate.acceptance;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

import com.northgate.app.NorthgateApplication;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.atomic.AtomicBoolean;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.env.OriginTrackedMapPropertySource;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.ConfigurableApplicationContext;
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.MutablePropertySources;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** Starts the whole API with other limits. The database works, so the wrong limit is the only reason not to start. */
@ExtendWith(OutputCaptureExtension.class)
class LimitsConfigurationAcceptanceTest {

    private static final String LIMITS = "northgate.limits.";
    private static final PostgreSQLContainer DATABASE = Postgres.create();

    @BeforeAll
    static void startDatabase() {
        DATABASE.start();
    }

    @AfterAll
    static void stopDatabase() {
        DATABASE.stop();
    }

    @ParameterizedTest
    @ValueSource(strings = {"connections", "connection-seconds", "lock-seconds", "transaction-seconds",
        "database-answer-seconds", "saves", "save-seconds"})
    void S13_AC5_does_not_start_without_a_limit(String limit, CapturedOutput output) {
        AtomicBoolean removed = new AtomicBoolean();
        SpringApplicationBuilder application = application().initializers(
                context -> removed.set(remove(LIMITS + limit, context.getEnvironment().getPropertySources())));

        assertDoesNotStart(application, output, limit);
        assertThat(removed).as("a configuration file defines it").isTrue();
    }

    @ParameterizedTest(name = "{0}=\"{1}\"")
    @CsvSource({
        "connections, 0", "connections, -1", "connections, 10.5", "connections, ten", "connections, ''",
        "connection-seconds, 0", "connection-seconds, -1", "connection-seconds, 1.5",
        "lock-seconds, 0", "lock-seconds, -1", "lock-seconds, 1.5",
        "transaction-seconds, 0", "transaction-seconds, -1", "transaction-seconds, 1.5",
        "database-answer-seconds, 0", "database-answer-seconds, -1", "database-answer-seconds, 1.5",
        "saves, 0", "saves, -1", "saves, 1.5",
        "save-seconds, 0", "save-seconds, -1", "save-seconds, 1.5"
    })
    void S13_AC5_does_not_start_with_a_wrong_limit(String limit, String value, CapturedOutput output) {
        assertDoesNotStart(application(), output, limit, "--" + LIMITS + limit + "=" + value);
    }

    @ParameterizedTest(name = "{0} connections and {1} saves")
    @CsvSource({"10, 10", "10, 11", "5, 5"})
    void S13_AC5_does_not_start_without_a_connection_that_saves_cannot_take(
            int connections, int saves, CapturedOutput output) {
        assertDoesNotStart(application(), output, "saves",
                "--" + LIMITS + "connections=" + connections, "--" + LIMITS + "saves=" + saves);
    }

    @Test
    void S13_AC5_starts_with_one_connection_that_saves_cannot_take() {
        try (var running = start(application(), "--" + LIMITS + "saves=9")) {
            assertThat(running.getEnvironment().getProperty(LIMITS + "connections")).isEqualTo("10");
        }
    }

    private static void assertDoesNotStart(
            SpringApplicationBuilder application, CapturedOutput output, String limit, String... extra) {
        assertThat(catchThrowable(() -> start(application, extra).close()))
                .as("the API must not start").isInstanceOf(Exception.class);
        assertThat(plain(output.getAll())).contains(plain(LIMITS + limit));
    }

    private static SpringApplicationBuilder application() {
        return new SpringApplicationBuilder(NorthgateApplication.class);
    }

    private static ConfigurableApplicationContext start(SpringApplicationBuilder application, String... extra) {
        List<String> arguments = new ArrayList<>(List.of("--server.port=0",
                "--spring.datasource.url=" + DATABASE.getJdbcUrl(),
                "--spring.datasource.username=" + DATABASE.getUsername(),
                "--spring.datasource.password=" + DATABASE.getPassword()));
        arguments.addAll(List.of(extra));
        return application.run(arguments.toArray(String[]::new));
    }

    /** Deletes a property from the loaded files. An argument could only replace it. */
    private static boolean remove(String property, MutablePropertySources sources) {
        boolean found = false;
        for (var source : sources.stream().toList()) {
            if (source instanceof MapPropertySource map) {
                Map<String, Object> rest = new HashMap<>(map.getSource());
                if (rest.keySet().removeIf(name -> plain(name).equals(plain(property)))) {
                    // This type reads the values of a file. Another one breaks every value, and the start fails for that reason.
                    sources.replace(map.getName(), new OriginTrackedMapPropertySource(map.getName(), rest));
                    found = true;
                }
            }
        }
        return found;
    }

    /** `lock-seconds` and `lockSeconds` name the same property. */
    private static String plain(String text) {
        return text.replace("-", "").toLowerCase(Locale.ROOT);
    }
}
