package com.northgate.acceptance.review;

import static com.northgate.acceptance.review.ReviewApi.JSON;
import static com.northgate.acceptance.review.ReviewApi.id;
import static com.northgate.acceptance.review.ReviewApi.problem;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

import java.sql.SQLException;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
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
import org.springframework.core.env.MapPropertySource;
import org.springframework.core.env.MutablePropertySources;
import org.springframework.core.env.SystemEnvironmentPropertySource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/** Starts the whole API several times with the same database. Every start that must fail has only one wrong value. */
@ExtendWith(OutputCaptureExtension.class)
class ReviewConfigurationAcceptanceTest {

    private static ReviewDatabase database;

    @BeforeAll
    static void startDatabase() {
        database = new ReviewDatabase();
    }

    @AfterAll
    static void stopDatabase() {
        database.close();
    }

    @Test
    void R07_AC7_new_thresholds_and_types_are_only_for_new_quotes() {
        List<JsonNode> before;
        try (var delivered = ReviewApi.start(database, "agent-a", "Agent A")) {
            before = List.of(
                    delivered.created("Kept Workshop", "WORKSHOP", "1500000.00", "2027-02-01"),
                    delivered.created("Kept Restaurant", "RESTAURANT", "600000.00", "2027-02-01"),
                    delivered.created("Kept Office", "OFFICE", "900000.00", "2027-02-01"));
        }
        assertThat(before.stream().map(quote -> quote.path("status").asString()))
                .containsExactly("PENDING_REVIEW", "PENDING_REVIEW", "READY");

        // The names that Compose gives to the API.
        Map<String, Object> environment = Map.of("NORTHGATE_REVIEW_HIGHVALUETHRESHOLD", "400000",
                "NORTHGATE_REVIEW_HIGHRISKTHRESHOLD", "200000", "NORTHGATE_REVIEW_HIGHRISKTYPES", "OFFICE");
        try (var changed = ReviewApi.start(withEnvironment(environment), database, "agent-b", "Agent B")) {
            for (JsonNode quote : before) {
                // Everything is as before, but now another agent asks, who can review the ones that wait (S31_AC4).
                boolean waits = quote.path("status").asString().equals("PENDING_REVIEW");
                assertThat(quote.path("canReview").asBoolean(true)).as("their creator").isFalse();
                assertThat(changed.open(id(quote))).isEqualTo(((ObjectNode) quote.deepCopy()).put("canReview", waits));
            }

            String value = "{\"code\": \"HIGH_VALUE\", \"threshold\": \"400000.00\"}";
            String risk = "{\"code\": \"HIGH_RISK_BUSINESS\", \"threshold\": \"200000.00\"}";
            assertReasons(changed, "OFFICE", "200000.00", "[]");
            assertReasons(changed, "OFFICE", "300000.00", "[" + risk + "]");
            assertReasons(changed, "OFFICE", "400000.00", "[" + risk + "]");
            assertReasons(changed, "OFFICE", "400000.01", "[" + value + ", " + risk + "]");
            assertReasons(changed, "RESTAURANT", "400000.00", "[]");
            assertReasons(changed, "WORKSHOP", "400000.01", "[" + value + "]");

            // The earlier quotes also keep their decision when they are reviewed or issued.
            JsonNode approved = changed.reviewed(id(before.getFirst()), "APPROVED");
            assertThat(approved.path("reviewReasons")).isEqualTo(before.getFirst().path("reviewReasons"));
            problem(changed.review(id(before.getLast()), "APPROVED", "Good"), 422, "REVIEW_NOT_REQUIRED");
            changed.issued(id(before.getLast()));
        }
    }

    @Test
    void R07_AC7_a_quote_created_before_this_story_needs_no_review() throws SQLException {
        try (var api = ReviewApi.start(database, "agent-a", "Agent A")) {
            String old = UUID.randomUUID().toString();
            // Only the columns of S01, as the earlier version of the API wrote them.
            database.execute("""
                    insert into quote (id, business_name, business_type, insured_value, annual_premium, loading_threshold,
                        minimum_premium, rate_per_thousand, loading_factor, loading_applied, minimum_applied, start_date,
                        valid_until, created_by_id, created_by_name, created_at, version)
                    values (?::uuid, 'Old Workshop', 'WORKSHOP', 2000000.00, 9900.00, 500000.00, 150.00, 4.50, 1.10, true, false,
                        '2027-02-01', '2027-01-21', 'agent-a', 'Agent A', '2026-12-22T09:00:00Z', 0)
                    """, old);

            JsonNode quote = api.open(old);
            assertThat(quote.path("status").asString()).isEqualTo("READY");
            assertThat(quote.path("reviewReasons")).isEqualTo(JSON.readTree("[]"));
            assertThat(quote.has("review")).isFalse();
            problem(api.review(old, "APPROVED", "Good"), 422, "REVIEW_NOT_REQUIRED");
            api.issued(old);
        }
    }

    @Test
    void R07_AC7_zero_reviews_every_quote_and_the_maximum_turns_a_condition_off() {
        try (var api = ReviewApi.start(database, "agent-a", "Agent A",
                "--northgate.review.high-value-threshold=0", "--northgate.review.high-risk-threshold=2000000.00")) {
            String value = "[{\"code\": \"HIGH_VALUE\", \"threshold\": \"0.00\"}]";
            assertReasons(api, "OFFICE", "10000.00", value);
            assertReasons(api, "WORKSHOP", "2000000.00", value);
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "northgate.review.high-value-threshold", "northgate.review.high-risk-threshold", "northgate.review.high-risk-types"
    })
    void R07_AC7_does_not_start_without_a_property(String property, CapturedOutput output) {
        SpringApplicationBuilder application = ReviewApi.application()
                .initializers(context -> remove(property, context.getEnvironment().getPropertySources()));

        assertThat(catchThrowable(() -> ReviewApi.start(application, database, "agent-a", "Agent A").close()))
                .isInstanceOf(Exception.class);
        assertThat(plain(output.getAll())).contains(plain(property));
    }

    @ParameterizedTest(name = "{0}=\"{1}\"")
    @CsvSource({
        "northgate.review.high-value-threshold, ''",
        "northgate.review.high-value-threshold, abc",
        "northgate.review.high-value-threshold, -0.01",
        "northgate.review.high-risk-threshold, ''",
        "northgate.review.high-risk-threshold, abc",
        "northgate.review.high-risk-threshold, -0.01",
        "northgate.review.high-risk-types, ''",
        "northgate.review.high-risk-types, BAKERY",
        "northgate.review.high-risk-types, 'RESTAURANT, BAKERY'"
    })
    void R07_AC7_does_not_start_with_a_wrong_property(String property, String value, CapturedOutput output) {
        assertThat(catchThrowable(() ->
                ReviewApi.start(database, "agent-a", "Agent A", "--" + property + "=" + value).close()))
                .isInstanceOf(Exception.class);
        assertThat(plain(output.getAll())).contains(plain(property));
    }

    private static void assertReasons(ReviewApi api, String type, String insuredValue, String reasons) {
        JsonNode quote = api.created("Configured " + type, type, insuredValue, "2027-02-01");
        assertThat(quote.path("reviewReasons")).as("%s %s", type, insuredValue).isEqualTo(JSON.readTree(reasons));
        assertThat(quote.path("status").asString()).as("%s %s", type, insuredValue)
                .isEqualTo("[]".equals(reasons) ? "READY" : "PENDING_REVIEW");
        assertThat(api.open(id(quote))).isEqualTo(quote);
    }

    /** Adds environment variables. Spring reads their names in another way than the ones of arguments. */
    private static SpringApplicationBuilder withEnvironment(Map<String, Object> variables) {
        return ReviewApi.application().initializers(context -> context.getEnvironment().getPropertySources()
                .addFirst(new SystemEnvironmentPropertySource("compose-systemEnvironment", variables)));
    }

    /** Deletes a property from the loaded files. An argument could only replace it. */
    private static void remove(String property, MutablePropertySources sources) {
        boolean found = false;
        for (var source : sources.stream().toList()) {
            if (source instanceof MapPropertySource map) {
                Map<String, Object> rest = new HashMap<>(map.getSource());
                // A list in YAML has one name for each value: `high-risk-types[0]`.
                if (rest.keySet().removeIf(name -> plain(name).replaceAll("\\[\\d+]$", "").equals(plain(property)))) {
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

    /** `high-risk-types` and `highRiskTypes` name the same property. */
    private static String plain(String text) {
        return text.replace("-", "").toLowerCase(Locale.ROOT);
    }
}
