package com.northgate.acceptance.review;

import static com.northgate.acceptance.review.ReviewApi.JSON;
import static com.northgate.acceptance.review.ReviewApi.ok;
import static com.northgate.acceptance.review.ReviewApi.problem;
import static org.assertj.core.api.Assertions.assertThat;

import java.net.http.HttpResponse;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.RepeatedTest;
import tools.jackson.databind.JsonNode;

/** Three agents, each with a running API of its own and the same database. */
class SimultaneousReviewAcceptanceTest {

    @RepeatedTest(2)
    void R07_AC9_only_one_of_two_simultaneous_reviews_is_stored() throws Exception {
        try (var database = new ReviewDatabase();
                var agentA = ReviewApi.start(database, "agent-a", "Agent A");
                var agentB = ReviewApi.start(database, "agent-b", "Agent B");
                var agentC = ReviewApi.start(database, "agent-c", "Agent C")) {
            String quote = agentA.quoteP("Disputed Bar");

            List<HttpResponse<String>> answers = database.together(quote, List.of(
                    () -> agentB.reviewLater(quote, "APPROVED", "Comment of B"),
                    () -> agentC.reviewLater(quote, "REJECTED", "Comment of C")));

            boolean approved = answers.getFirst().statusCode() == 200;
            JsonNode accepted = ok(answers.get(approved ? 0 : 1));
            problem(answers.get(approved ? 1 : 0), 409, "QUOTE_ALREADY_REVIEWED");
            assertThat(accepted.path("status").asString()).isEqualTo(approved ? "READY" : "REJECTED");
            JsonNode review = accepted.path("review");
            assertThat(review).isEqualTo(JSON.valueToTree(Map.of(
                    "decision", approved ? "APPROVED" : "REJECTED",
                    "comment", approved ? "Comment of B" : "Comment of C",
                    "reviewedBy", approved ? Map.of("id", "agent-b", "name", "Agent B") : Map.of("id", "agent-c", "name", "Agent C"),
                    "reviewedAt", review.path("reviewedAt").asString())));
            assertThat(agentA.open(quote)).isEqualTo(accepted);
            assertThat(database.quote(quote)).containsAllEntriesOf(Map.of(
                    "review_status", approved ? "APPROVED" : "REJECTED",
                    "review_comment", approved ? "Comment of B" : "Comment of C",
                    "reviewed_by_id", approved ? "agent-b" : "agent-c",
                    "reviewed_by_name", approved ? "Agent B" : "Agent C"));
        }
    }
}
