package com.northgate.acceptance.review;

import static com.northgate.acceptance.review.ReviewApi.JSON;
import static com.northgate.acceptance.review.ReviewApi.id;
import static com.northgate.acceptance.review.ReviewApi.ok;
import static org.assertj.core.api.Assertions.assertThat;

import java.sql.SQLException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;

/**
 * What the list, its filters, the quote and the actions say about the same quote at the same moment. Every test starts
 * without quotes at 10:00 in Madrid on 24 December 2026, so a new quote is valid until 23 January 2027.
 */
class QuoteStartDateAcceptanceTest {
    private static final String START = "2026-12-24T09:00:00Z";
    private static final String BEFORE_MIDNIGHT = "2026-12-24T22:59:59.999Z";
    private static final String MIDNIGHT = "2026-12-24T23:00:00Z";
    private static final List<String> STATUSES =
            List.of("READY", "PENDING_REVIEW", "REJECTED", "EXPIRED", "START_DATE_PASSED", "ISSUED");

    /** The last moment of a day and the first one of the next, in Madrid. */
    private static final List<String> MOMENTS = List.of(
            BEFORE_MIDNIGHT, MIDNIGHT, "2026-12-25T22:59:59Z", "2026-12-25T23:00:00Z",
            "2027-01-22T22:59:59Z", "2027-01-22T23:00:00Z", "2027-01-23T22:59:59Z", "2027-01-23T23:00:00Z");

    /** The status at each of the moments, by start date. A quote that is open is ready or waits for review. */
    private static final Map<String, List<String>> BY_START_DATE = Map.of(
            "2026-12-24", List.of("open", "passed", "passed", "passed", "passed", "passed", "passed", "EXPIRED"),
            "2026-12-25", List.of("open", "open", "open", "passed", "passed", "passed", "passed", "EXPIRED"),
            "2027-01-22", List.of("open", "open", "open", "open", "open", "passed", "passed", "EXPIRED"),
            // The start date is also the last valid day, or comes after it: then the quote only expires.
            "2027-01-23", List.of("open", "open", "open", "open", "open", "open", "open", "EXPIRED"),
            "2027-01-24", List.of("open", "open", "open", "open", "open", "open", "open", "EXPIRED"));

    private static ReviewDatabase database;
    private static ReviewApi creator;
    private static ReviewApi reviewer;

    @BeforeAll
    static void startApis() {
        database = new ReviewDatabase();
        creator = ReviewApi.start(database, "agent-a", "Agent A");
        // The same name: only the ID says who created a quote.
        reviewer = ReviewApi.start(database, "agent-b", "Agent A");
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
        database.execute("truncate quote, quote_review_reason");
        setTime(START);
    }

    // S31_AC1

    @Test
    void S31_AC1_S31_AC3_S31_AC4_the_list_its_filters_and_the_quote_say_the_same_around_every_midnight() {
        Map<String, List<String>> expected = new LinkedHashMap<>();
        Map<String, String> issueBy = new LinkedHashMap<>();
        BY_START_DATE.forEach((startDate, statuses) -> {
            String ready = readyQuote(startDate);
            String waiting = waitingQuote(startDate);
            String approved = waitingQuote(startDate);
            reviewer.reviewed(approved, "APPROVED");
            expected.put(ready, statuses.stream().map(status -> statusOf(status, "READY")).toList());
            expected.put(waiting, statuses.stream().map(status -> statusOf(status, "PENDING_REVIEW")).toList());
            expected.put(approved, statuses.stream().map(status -> statusOf(status, "READY")).toList());
            for (String quote : List.of(ready, waiting, approved)) {
                issueBy.put(quote, "2027-01-24".equals(startDate) ? "2027-01-23" : startDate);
            }
        });
        String rejected = waitingQuote("2026-12-24");
        reviewer.reviewed(rejected, "REJECTED");
        expected.put(rejected, MOMENTS.stream().map(moment -> "REJECTED").toList());
        String issued = readyQuote("2026-12-24");
        creator.issued(issued);
        expected.put(issued, MOMENTS.stream().map(moment -> "ISSUED").toList());

        for (int i = 0; i < MOMENTS.size(); i++) {
            int moment = i;
            String now = MOMENTS.get(i);
            setTime(now);
            Map<String, String> statuses = new LinkedHashMap<>();
            expected.forEach((quote, all) -> statuses.put(quote, all.get(moment)));

            Map<String, String> listed = new LinkedHashMap<>();
            list("?size=100").path("items").forEach(item -> listed.put(id(item), item.path("status").asString()));
            assertThat(listed).as("the list at %s", now).containsExactlyInAnyOrderEntriesOf(statuses);

            for (String status : STATUSES) {
                List<String> quotes = statuses.entrySet().stream()
                        .filter(entry -> entry.getValue().equals(status)).map(Map.Entry::getKey).toList();
                JsonNode page = list("?size=100&status=" + status);
                assertThat(ids(page)).as("filter %s at %s", status, now).containsExactlyInAnyOrderElementsOf(quotes);
                assertThat(page.path("totalItems").asInt(-1)).as("total of %s at %s", status, now).isEqualTo(quotes.size());
                assertThat(page.path("items").valueStream().map(item -> item.path("status").asString()))
                        .as("rows of %s at %s", status, now).allMatch(status::equals);
            }

            statuses.forEach((quote, status) -> {
                boolean open = List.of("READY", "PENDING_REVIEW").contains(status);
                for (ReviewApi agent : List.of(creator, reviewer)) {
                    JsonNode opened = agent.open(quote);
                    assertThat(opened.path("status").asString()).as("the quote at %s", now).isEqualTo(status);
                    assertIssueBy(opened, open ? issueBy.get(quote) : null);
                    assertCanReview(opened, agent == reviewer && "PENDING_REVIEW".equals(status));
                }
            });
        }
    }

    // Helpers

    private static String waitingQuote(String startDate) {
        return id(creator.created("Waiting Bar", "RESTAURANT", "600000.00", startDate));
    }

    private static String readyQuote(String startDate) {
        return id(creator.created("Ready Office", "OFFICE", "300000.00", startDate));
    }

    private static String statusOf(String status, String open) {
        return switch (status) {
            case "open" -> open;
            case "passed" -> "START_DATE_PASSED";
            default -> status;
        };
    }

    /** @param day {@code null} when the field must be absent, which is not the same as {@code null} in JSON */
    private static void assertIssueBy(JsonNode quote, String day) {
        assertThat(quote.has("issueBy")).as("issueBy in %s", quote).isEqualTo(day != null);
        assertThat(quote.path("issueBy").asString("")).isEqualTo(day == null ? "" : day);
    }

    private static void assertCanReview(JsonNode quote, boolean expected) {
        assertThat(quote.path("canReview").isBoolean()).as("canReview in %s", quote).isTrue();
        assertThat(quote.path("canReview").asBoolean()).as("canReview in %s", quote).isEqualTo(expected);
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
