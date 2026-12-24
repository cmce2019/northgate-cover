package com.northgate.acceptance.quoting;

import static com.northgate.acceptance.quoting.QuotingClient.JSON;
import static com.northgate.acceptance.quoting.QuotingClient.problem;
import static com.northgate.acceptance.quoting.QuotingClient.request;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

import com.northgate.acceptance.Postgres;
import com.northgate.app.NorthgateApplication;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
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
import tools.jackson.databind.JsonNode;

/** Starts the whole API with other values. Every start that must fail has only one wrong value. */
@ExtendWith(OutputCaptureExtension.class)
class QuotingConfigurationAcceptanceTest {

    private static final PostgreSQLContainer DATABASE = Postgres.create();

    @BeforeAll
    static void startDatabase() {
        DATABASE.start();
    }

    @AfterAll
    static void stopDatabase() {
        DATABASE.stop();
    }

    @Test
    void R01_AC7_every_value_comes_from_the_configuration() {
        String longId = "a".repeat(255);
        String longName = "ñ".repeat(255);
        try (var running = start(application(),
                "--NORTHGATE_TIME_ZONE=America/New_York", "--NORTHGATE_AGENT_ID=" + longId,
                "--NORTHGATE_AGENT_NAME=" + longName, "--northgate.quoting.validity-days=1",
                "--northgate.quoting.max-start-days-ahead=0", "--northgate.rating.rates-per-thousand.office=2.505",
                "--northgate.rating.min-insured-value=20000.00", "--northgate.rating.max-insured-value=900000.00")) {
            // Already 24 December in Madrid, still the 23rd in New York.
            running.getBean(TestClock.class).set("2026-12-24T03:00:00Z");
            var api = new QuotingClient(running.getEnvironment().getProperty("local.server.port", Integer.class));

            JsonNode reference = JSON.readTree(api.get("/api/v1/reference-data").body());
            assertThat(reference.path("businessTypes").path(0))
                    .isEqualTo(JSON.readTree("{\"code\":\"OFFICE\",\"name\":\"Office\",\"ratePerThousand\":\"2.505\"}"));
            assertThat(reference.path("minInsuredValue").asString()).isEqualTo("20000.00");
            assertThat(reference.path("maxInsuredValue").asString()).isEqualTo("900000.00");
            assertThat(reference.path("maxStartDaysAhead").asInt()).isZero();
            assertThat(reference.path("quoteValidityDays").asInt()).isEqualTo(1);
            assertThat(reference.path("businessTimeZone").asString()).isEqualTo("America/New_York");

            JsonNode quote = api.created(request("Configured Office", "OFFICE", "100000.00", "2026-12-23"));
            assertThat(quote.path("annualPremium").asString()).isEqualTo("250.50");
            assertThat(quote.path("validUntil").asString()).isEqualTo("2026-12-24");
            assertThat(quote.path("createdBy")).isEqualTo(JSON.valueToTree(Map.of("id", longId, "name", longName)));
            assertThat(api.open(quote.path("id").asString())).isEqualTo(quote);

            JsonNode rejected = problem(api.create(request("Configured Office", "OFFICE", "100000.00", "2026-12-24")),
                    422, "START_DATE_OUT_OF_RANGE");
            assertThat(rejected.get("params"))
                    .isEqualTo(JSON.readTree("{\"min\":\"2026-12-23\",\"max\":\"2026-12-23\"}"));
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"northgate.quoting.validity-days", "northgate.quoting.max-start-days-ahead"})
    void R01_AC7_does_not_start_without_a_property(String property, CapturedOutput output) {
        SpringApplicationBuilder application = application()
                .initializers(context -> remove(property, context.getEnvironment().getPropertySources()));

        assertThat(catchThrowable(() -> start(application).close())).isInstanceOf(Exception.class);
        assertThat(plain(output.getAll())).contains(plain(property));
    }

    @ParameterizedTest(name = "{0}=\"{1}\"")
    @CsvSource({
        "northgate.quoting.validity-days, 0",
        "northgate.quoting.validity-days, abc",
        "northgate.quoting.validity-days, ''",
        "northgate.quoting.max-start-days-ahead, -1",
        "northgate.quoting.max-start-days-ahead, abc",
        "northgate.quoting.max-start-days-ahead, ''"
    })
    void R01_AC7_does_not_start_with_a_wrong_property(String property, String value, CapturedOutput output) {
        assertThat(catchThrowable(() -> start(application(), "--" + property + "=" + value).close()))
                .isInstanceOf(Exception.class);
        assertThat(plain(output.getAll())).contains(plain(property));
    }

    @Test
    void R01_AC7_does_not_start_with_an_unknown_time_zone() {
        assertThat(catchThrowable(() -> start(application(), "--NORTHGATE_TIME_ZONE=Europe/Atlantis").close()))
                .isInstanceOf(Exception.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"NORTHGATE_AGENT_ID", "NORTHGATE_AGENT_NAME"})
    void R01_AC1_does_not_start_with_a_blank_or_too_long_agent(String variable) {
        for (String value : List.of("", "   ", "a".repeat(256))) {
            assertThat(catchThrowable(() -> start(application(), "--" + variable + "=" + value).close()))
                    .as("%s with %s characters", variable, value.length()).isInstanceOf(Exception.class);
        }
    }

    private static SpringApplicationBuilder application() {
        return new SpringApplicationBuilder(NorthgateApplication.class, TestClock.Replacement.class);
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
    private static void remove(String property, MutablePropertySources sources) {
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
        if (!found) {
            throw new IllegalArgumentException("No configuration file defines it");
        }
    }

    /** `validity-days` and `validityDays` name the same property. */
    private static String plain(String text) {
        return text.replace("-", "").toLowerCase(Locale.ROOT);
    }
}
