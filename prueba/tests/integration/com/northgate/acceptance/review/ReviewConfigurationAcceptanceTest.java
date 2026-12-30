package com.northgate.acceptance.review;

import static com.northgate.acceptance.review.ReviewApi.JSON;
import static com.northgate.acceptance.review.ReviewApi.id;
import static com.northgate.acceptance.review.ReviewApi.problem;
import static org.assertj.core.api.Assertions.assertThat;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.boot.test.system.OutputCaptureExtension;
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
}
