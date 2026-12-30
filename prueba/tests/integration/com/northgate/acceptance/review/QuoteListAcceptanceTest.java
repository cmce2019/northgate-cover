package com.northgate.acceptance.review;

import static com.northgate.acceptance.review.ReviewApi.JSON;
import static com.northgate.acceptance.review.ReviewApi.id;
import static com.northgate.acceptance.review.ReviewApi.ok;
import static org.assertj.core.api.Assertions.assertThat;

import java.sql.SQLException;
import java.util.List;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/** Every test starts without quotes, on 23 December 2026. */
class QuoteListAcceptanceTest {
    private static ReviewDatabase database;
    private static ReviewApi creator;
    private static ReviewApi reviewer;

    @BeforeAll
    static void startApis() {
        database = new ReviewDatabase();
        creator = ReviewApi.start(database, "agent-a", "Agent A");
        reviewer = ReviewApi.start(database, "agent-b", "Agent B");
    }

    @AfterAll
    static void stopApis() {
        if (creator != null) {
            creator.close();
        }
        if (reviewer != null) {
            reviewer.close();
        }
        database.close();
    }

    @BeforeEach
    void startWithoutQuotes() throws SQLException {
        // `policy` has no foreign key to `quote`, and its movements cannot be deleted.
        if (!database.query("select table_name from information_schema.tables where table_name = 'quote_review_reason'").isEmpty()) {
            database.execute("truncate quote, quote_review_reason");
        }
        setTime(ReviewApi.START);
    }

    @Test
    void R07_AC8_the_quotes_waiting_are_listed_newest_first_until_their_review() {
        String oldest = creator.quoteP("Bar P");
        setTime("2026-12-23T09:15:30.123457Z");
        creator.created("Ready Office", "OFFICE", "300000.00", "2026-12-23");
        String newest = id(reviewer.created("Large Shop", "RETAIL_SHOP", "1000000.01", "2027-01-05"));

        assertThat(list("?status=PENDING_REVIEW")).isEqualTo(JSON.readTree("""
                {"items": [
                   {"id": "%s", "businessName": "Large Shop", "businessType": "RETAIL_SHOP", "insuredValue": "1000000.01",
                    "annualPremium": "2310.00", "startDate": "2027-01-05", "validUntil": "2027-01-22",
                    "status": "PENDING_REVIEW", "createdBy": {"id": "agent-b", "name": "Agent B"}},
                   {"id": "%s", "businessName": "Bar P", "businessType": "RESTAURANT", "insuredValue": "600000.00",
                    "annualPremium": "2244.00", "startDate": "2027-02-01", "validUntil": "2027-01-22",
                    "status": "PENDING_REVIEW", "createdBy": {"id": "agent-a", "name": "Agent A"}}],
                 "page": 0, "size": 20, "totalItems": 2, "totalPages": 1}
                """.formatted(newest, oldest)));

        reviewer.reviewed(oldest, "APPROVED");

        JsonNode afterReview = list("?status=PENDING_REVIEW");
        assertThat(ids(afterReview)).containsExactly(newest);
        assertThat(afterReview.path("totalItems").asInt()).isEqualTo(1);
    }

    private static JsonNode list(String query) {
        return ok(creator.get("/api/v1/quotes" + query));
    }

    private static List<String> ids(JsonNode page) {
        return page.path("items").valueStream().map(ReviewApi::id).toList();
    }

    private static void setTime(String instant) {
        creator.setTime(instant);
        reviewer.setTime(instant);
    }
}
