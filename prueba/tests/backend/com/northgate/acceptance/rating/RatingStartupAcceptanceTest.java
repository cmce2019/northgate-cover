package com.northgate.acceptance.rating;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

import com.northgate.app.NorthgateApplication;
import com.northgate.rating.api.BusinessType;
import com.northgate.rating.api.PremiumRating;
import com.northgate.shared.Money;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse.BodyHandlers;
import java.time.Duration;
import java.util.Arrays;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.context.ConfigurableApplicationContext;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.utility.DockerImageName;

/** The whole API with its own database, so that a wrong rate is the only possible reason not to start. */
@ExtendWith(OutputCaptureExtension.class)
class RatingStartupAcceptanceTest {

    private static final String OFFICE = "northgate.rating.rates-per-thousand.office";

    private static GenericContainer<?> database;

    @BeforeAll
    static void startDatabase() {
        String image = System.getProperty("postgres.image");
        assertThat(image).as("system property postgres.image, set by Surefire").isNotBlank();
        database = new GenericContainer<>(DockerImageName.parse(image))
                .withEnv("POSTGRES_USER", "rating")
                .withEnv("POSTGRES_PASSWORD", "rating")
                .withEnv("POSTGRES_DB", "rating")
                .withExposedPorts(5432)
                .waitingFor(Wait.forLogMessage(".*database system is ready to accept connections.*\\s", 2)
                        .withStartupTimeout(Duration.ofMinutes(2)));
        database.start();
    }

    @AfterAll
    static void stopDatabase() {
        if (database != null) {
            database.stop();
        }
    }

    @Test
    void E03_AC4_api_starts_with_the_delivered_values() throws Exception {
        try (var api = application().run(arguments()); var client = HttpClient.newHttpClient()) {
            String port = api.getEnvironment().getProperty("local.server.port");
            var request = HttpRequest.newBuilder(URI.create("http://localhost:" + port + "/api/v1/health")).build();

            assertThat(client.send(request, BodyHandlers.ofString()).statusCode()).isEqualTo(200);
            assertThat(api.getBean(PremiumRating.class).rate(BusinessType.RETAIL_SHOP, Money.of("500000.01"))
                    .annualPremium()).isEqualTo(Money.of("1155.00"));
        }
    }

    @Test
    void E03_AC4_api_does_not_start_without_a_rate(CapturedOutput output) {
        assertDoesNotStart(application().initializers(RatingContext.without(OFFICE)), output, OFFICE);
    }

    @Test
    void E03_AC4_api_does_not_start_with_a_wrong_factor(CapturedOutput output) {
        String property = "northgate.rating.loading-factor";
        assertDoesNotStart(application(), output, property, "--" + property + "=abc");
    }

    private static void assertDoesNotStart(
            SpringApplicationBuilder application, CapturedOutput output, String property, String... extra) {
        Throwable failure = catchThrowable(() -> {
            ConfigurableApplicationContext api = application.run(arguments(extra));
            api.close();
        });

        assertThat(failure).as("the API must not start").isInstanceOf(Exception.class);
        assertThat(output.getAll()).contains(property);
    }

    private static SpringApplicationBuilder application() {
        return new SpringApplicationBuilder(NorthgateApplication.class);
    }

    private static String[] arguments(String... extra) {
        String[] common = {
            "--server.port=0",
            "--spring.datasource.url=jdbc:postgresql://" + database.getHost() + ":" + database.getMappedPort(5432)
                    + "/rating",
            "--spring.datasource.username=rating",
            "--spring.datasource.password=rating"
        };
        String[] all = Arrays.copyOf(common, common.length + extra.length);
        System.arraycopy(extra, 0, all, common.length, extra.length);
        return all;
    }
}
