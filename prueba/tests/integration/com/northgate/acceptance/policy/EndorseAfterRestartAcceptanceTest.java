package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.EndorsementClient.Change.FIRST;
import static com.northgate.acceptance.policy.EndorsementClient.endorsed;
import static com.northgate.acceptance.policy.PolicyClient.JSON;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Tokens;
import com.northgate.app.NorthgateApplication;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import tools.jackson.databind.JsonNode;

/** Starts the whole API twice with the same database. */
class EndorseAfterRestartAcceptanceTest {

    @Test
    void R03_AC1_another_rate_applies_to_the_new_version_only() {
        try (var database = new PolicyDatabase()) {
            JsonNode before;
            try (var delivered = start(database)) {
                var api = new PolicyClient(port(delivered));
                before = api.issued(api.retailQuote("Old Rate Shop", "2026-12-23"));
            }

            try (var changed = start(database, "--northgate.rating.rates-per-thousand.retail-shop=9.99",
                    "--northgate.rating.loading-threshold=1000.00", "--northgate.rating.loading-factor=2.50",
                    "--northgate.rating.minimum-premium=7000.00")) {
                JsonNode after = endorsed(new EndorsementClient(port(changed), Tokens.bearer("agent-b", "Agent B"))
                        .endorse(before.path("id").asString(), 0, FIRST));

                assertThat(after.path("versions").path(0)).isEqualTo(before.path("versions").path(0));
                assertThat(after.path("movements").path(0)).isEqualTo(before.path("movements").path(0));
                JsonNode version = after.path("versions").path(1);
                assertThat(version.path("annualPremium").asString()).isEqualTo("14985.00");
                assertThat(version.path("rating")).isEqualTo(JSON.readTree("""
                        {"ratePerThousand": "9.99", "loadingThreshold": "1000.00", "loadingFactor": "2.50",
                         "minimumPremium": "7000.00", "loadingApplied": true, "minimumApplied": false}
                        """));
                // From the stored 630.00: (14985.00 - 630.00) x 182 / 365.
                JsonNode movement = after.path("movements").path(1);
                assertThat(movement.path("amount").asString()).isEqualTo("7157.84");
                assertThat(movement.path("recordedBy")).isEqualTo(JSON.readTree("{\"id\": \"agent-b\", \"name\": \"Agent B\"}"));
            }
        }
    }

    private static int port(ConfigurableApplicationContext running) {
        return running.getEnvironment().getProperty("local.server.port", Integer.class);
    }

    private static ConfigurableApplicationContext start(PolicyDatabase database, String... extra) {
        Stream<String> own = Stream.concat(Stream.of("--server.port=0"), database.properties().entrySet().stream()
                .map(property -> "--" + property.getKey() + "=" + property.getValue()));
        return new SpringApplicationBuilder(NorthgateApplication.class, PolicyClock.Replacement.class)
                .run(Stream.concat(own, Stream.of(extra)).toArray(String[]::new));
    }
}
