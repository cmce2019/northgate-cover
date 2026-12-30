package com.northgate.acceptance.review;

import static com.northgate.acceptance.review.ReviewApi.JSON;
import static com.northgate.acceptance.review.ReviewApi.body;
import static com.northgate.acceptance.review.ReviewApi.newKey;
import static com.northgate.acceptance.review.ReviewApi.problem;
import static org.assertj.core.api.Assertions.assertThat;

import java.net.http.HttpResponse;
import java.util.List;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import tools.jackson.databind.JsonNode;

/** Two agents use the API with its delivered configuration and the same database, from 23 December 2026. */
class QuoteReviewAcceptanceTest {
    private static final String DAY_AFTER = "2027-01-22T23:00:00Z";
    private static final String HIGH_RISK = "{\"code\": \"HIGH_RISK_BUSINESS\", \"threshold\": \"500000.00\"}";

    private static ReviewDatabase database;
    private static ReviewApi creator;
    /** Has the same name as the creator, but another ID. */
    private static ReviewApi reviewer;

    @BeforeAll
    static void startApis() {
        database = new ReviewDatabase();
        creator = ReviewApi.start(database, "agent-a", "Agent A");
        reviewer = ReviewApi.start(database, "agent-b", "Agent A");
    }

    @AfterAll
    static void stopApis() {
        for (AutoCloseable started : new AutoCloseable[] {creator, reviewer, database}) {
            if (started != null) {
                try {
                    started.close();
                } catch (Exception e) {
                    throw new AssertionError(e);
                }
            }
        }
    }

    @BeforeEach
    void startOn23December() {
        setTime(ReviewApi.START);
    }

    // R07_AC3

    @Test
    void R07_AC3_a_quote_is_issued_only_after_its_approval_also_with_the_same_key() {
        String quote = creator.quoteP("Waiting Bar");
        String key = newKey();
        List<Object> before = database.stored(quote);

        problem(creator.issue(quote, key), 422, "QUOTE_REVIEW_PENDING");
        assertThat(database.stored(quote)).isEqualTo(before);

        reviewer.reviewed(quote, "APPROVED");
        HttpResponse<String> response = creator.issue(quote, key);

        assertThat(response.statusCode()).as(response.body()).isEqualTo(201);
        assertThat(response.headers().firstValue("Idempotency-Replayed")).isEmpty();
        JsonNode policy = body(response);
        assertThat(policy.path("quoteId").asString()).isEqualTo(quote);
        // 600,000 x 3.40 / 1000 x 1.10
        assertThat(policy.path("movements").path(0).path("amount").asString()).isEqualTo("2244.00");
        JsonNode issued = creator.open(quote);
        assertThat(issued.path("status").asString()).isEqualTo("ISSUED");
        assertThat(issued.path("review").path("decision").asString()).isEqualTo("APPROVED");
        assertThat(issued.path("reviewReasons")).isEqualTo(JSON.readTree("[" + HIGH_RISK + "]"));

        String rejected = creator.quoteP("Rejected Bar");
        reviewer.reviewed(rejected, "REJECTED");
        List<Object> stored = database.stored(rejected);
        problem(creator.issue(rejected), 422, "QUOTE_REJECTED");
        assertThat(database.stored(rejected)).isEqualTo(stored);
    }

    @ParameterizedTest
    @CsvSource({"APPROVED, REJECTED", "REJECTED, APPROVED", "APPROVED, APPROVED"})
    void R07_AC5_a_review_is_final(String first, String second) {
        String quote = creator.quoteP("Final Bar");
        reviewer.reviewed(quote, first);

        assertRejected(reviewer, quote, second, 409, "QUOTE_ALREADY_REVIEWED");
        assertRejected(creator, quote, second, 409, "QUOTE_ALREADY_REVIEWED");
        setTime(DAY_AFTER);
        assertRejected(creator, quote, second, 409, "QUOTE_ALREADY_REVIEWED");
    }

    // Helpers

    private static void setTime(String instant) {
        creator.setTime(instant);
        reviewer.setTime(instant);
    }

    private static JsonNode assertRejected(ReviewApi agent, String quote, String decision, int status, String code) {
        List<Object> before = database.stored(quote);

        JsonNode problem = problem(agent.review(quote, decision, "Another comment"), status, code);

        assertThat(database.stored(quote)).isEqualTo(before);
        return problem;
    }
}
