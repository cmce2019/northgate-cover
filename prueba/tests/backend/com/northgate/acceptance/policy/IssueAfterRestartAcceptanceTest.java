package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.PolicyClient.JSON;
import static com.northgate.acceptance.policy.PolicyClient.issued;
import static com.northgate.acceptance.policy.PolicyClient.newKey;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Tokens;
import com.northgate.app.NorthgateApplication;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import tools.jackson.databind.JsonNode;

/** Starts the whole API several times with the same database. */
class IssueAfterRestartAcceptanceTest {

    private static final String[] OTHER_RATING = {
        "--northgate.rating.rates-per-thousand.retail-shop=9.99", "--northgate.rating.loading-threshold=1000.00",
        "--northgate.rating.loading-factor=2.50", "--northgate.rating.minimum-premium=7000.00"
    };

    private static PolicyDatabase database;

    @BeforeAll
    static void startDatabase() {
        database = new PolicyDatabase();
    }

    @AfterAll
    static void stopDatabase() {
        database.close();
    }

    @Test
    void R02_AC7_a_policy_keeps_the_premium_and_rating_of_its_quote() {
        String quote;
        try (var delivered = start()) {
            quote = client(delivered).retailQuote("Kept Shop", "2026-12-23");
        }

        JsonNode policy;
        try (var changed = start(OTHER_RATING)) {
            PolicyClient api = client(changed);
            String other = api.retailQuote("New Shop", "2026-12-23");
            assertThat(api.openQuote(other).path("annualPremium").asString()).as("the other rates are used").isEqualTo("7492.50");

            policy = api.issued(quote);
            assertKept(policy);
            assertThat(api.openPolicy(policy.path("id").asString())).isEqualTo(policy);
        }

        try (var delivered = start()) {
            assertThat(client(delivered).openPolicy(policy.path("id").asString())).isEqualTo(policy);
        }
    }

    @Test
    void R02_AC4_two_agents_can_use_the_same_key() {
        String key = newKey();
        JsonNode first;
        try (var agentA = start()) {
            PolicyClient api = client(agentA);
            first = issued(api.issue(api.retailQuote("Shop of A", "2026-12-23"), key));
        }

        try (var agentB = start()) {
            PolicyClient api = new PolicyClient(port(agentB), Tokens.bearer("agent-b", "Agent B"));
            HttpResponse<String> response = api.issue(api.retailQuote("Shop of B", "2026-12-23"), key);

            JsonNode second = issued(response);
            assertThat(response.headers().firstValue("Idempotency-Replayed")).isEmpty();
            assertThat(second.path("id")).isNotEqualTo(first.path("id"));
            assertThat(second.path("movements").path(0).path("recordedBy"))
                    .isEqualTo(JSON.readTree("{\"id\": \"agent-b\", \"name\": \"Agent B\"}"));
        }
    }

    private static void assertKept(JsonNode policy) {
        assertThat(policy.path("premiumInForce").asString()).isEqualTo("630.00");
        assertThat(policy.path("versions").path(0).path("annualPremium").asString()).isEqualTo("630.00");
        assertThat(policy.path("versions").path(0).path("rating")).isEqualTo(JSON.readTree("""
                {"ratePerThousand": "2.10", "loadingThreshold": "500000.00", "loadingFactor": "1.10",
                 "minimumPremium": "150.00", "loadingApplied": false, "minimumApplied": false}
                """));
        assertThat(policy.path("movements").path(0).path("amount").asString()).isEqualTo("630.00");
    }

    private static PolicyClient client(ConfigurableApplicationContext running) {
        return new PolicyClient(port(running));
    }

    private static int port(ConfigurableApplicationContext running) {
        return running.getEnvironment().getProperty("local.server.port", Integer.class);
    }

    private static ConfigurableApplicationContext start(String... extra) {
        List<String> own = Stream.concat(Stream.of("--server.port=0"), database.properties().entrySet().stream()
                .map(property -> "--" + property.getKey() + "=" + property.getValue())).toList();
        return new SpringApplicationBuilder(NorthgateApplication.class, PolicyClock.Replacement.class)
                .run(Stream.concat(own.stream(), Stream.of(extra)).toArray(String[]::new));
    }
}
