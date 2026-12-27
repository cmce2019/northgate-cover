package com.northgate.acceptance.review;

import static com.northgate.acceptance.review.ReviewApi.JSON;
import static com.northgate.acceptance.review.ReviewApi.fieldsAndCodes;
import static com.northgate.acceptance.review.ReviewApi.id;
import static com.northgate.acceptance.review.ReviewApi.ok;
import static com.northgate.acceptance.review.ReviewApi.problem;
import static org.assertj.core.api.Assertions.assertThat;

import java.sql.SQLException;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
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

    @Test
    void S31_AC1_midnight_is_the_one_of_madrid_in_summer_too() {
        setTime("2027-06-10T08:00:00Z");
        String quote = readyQuote("2027-06-10");

        setTime("2027-06-10T21:59:59Z");
        assertThat(creator.statusOf(quote)).isEqualTo("READY");
        setTime("2027-06-10T22:00:00Z");
        assertThat(creator.statusOf(quote)).isEqualTo("START_DATE_PASSED");
        assertThat(ids(list("?status=START_DATE_PASSED"))).containsExactly(quote);
    }

    @Test
    void S31_AC1_the_new_status_has_pages_and_the_list_has_none_of_the_new_fields() {
        for (int i = 0; i < 3; i++) {
            waitingQuote("2026-12-24");
        }
        String open = readyQuote("2027-02-01");
        setTime(MIDNIGHT);

        JsonNode second = list("?status=START_DATE_PASSED&size=2&page=1");

        assertThat(List.of(second.path("items").size(), second.path("totalItems").asInt(-1), second.path("totalPages").asInt(-1)))
                .containsExactly(1, 3, 2);
        assertThat(ids(list("?status=READY"))).containsExactly(open);
        assertThat(creator.open(open).has("issueBy")).as("the quote has it").isTrue();
        list("").path("items").forEach(item -> {
            assertThat(item.has("issueBy")).isFalse();
            assertThat(item.has("canReview")).isFalse();
        });
    }

    // S31_AC2

    @ParameterizedTest
    @ValueSource(strings = {MIDNIGHT, "2026-12-25T09:00:00Z", "2027-01-23T22:59:59Z"})
    void S31_AC2_nobody_reviews_or_issues_a_quote_whose_start_date_passed(String now) {
        String waiting = waitingQuote("2026-12-24");
        String approved = waitingQuote("2026-12-24");
        reviewer.reviewed(approved, "APPROVED");
        String ready = readyQuote("2026-12-24");

        setTime(now);

        for (String decision : List.of("APPROVED", "REJECTED")) {
            assertStartDate(assertReviewRejected(reviewer, waiting, decision, 422, "QUOTE_START_DATE_PASSED"));
            // Before the check of the creator.
            assertStartDate(assertReviewRejected(creator, waiting, decision, 422, "QUOTE_START_DATE_PASSED"));
        }
        for (String quote : List.of(waiting, approved, ready)) {
            List<Object> before = database.stored(quote);
            assertStartDate(problem(creator.issue(quote), 422, "QUOTE_START_DATE_PASSED"));
            assertThat(database.stored(quote)).isEqualTo(before);
            assertThat(creator.statusOf(quote)).isEqualTo("START_DATE_PASSED");
        }
        assertThat(creator.open(waiting).has("review")).isFalse();
    }

    @Test
    void S31_AC2_the_start_date_itself_is_in_time_until_midnight_in_madrid() {
        String issuedInTime = waitingQuote("2026-12-24");
        String tooLate = waitingQuote("2026-12-24");
        setTime(BEFORE_MIDNIGHT);
        for (String quote : List.of(issuedInTime, tooLate)) {
            JsonNode approved = reviewer.reviewed(quote, "APPROVED");
            assertThat(approved.path("status").asString()).isEqualTo("READY");
            assertIssueBy(approved, "2026-12-24");
        }
        assertThat(creator.issued(issuedInTime).path("termStart").asString()).isEqualTo("2026-12-24");

        setTime(MIDNIGHT);

        assertThat(creator.statusOf(issuedInTime)).isEqualTo("ISSUED");
        JsonNode late = creator.open(tooLate);
        assertThat(late.path("status").asString()).isEqualTo("START_DATE_PASSED");
        assertThat(late.path("review").path("decision").asString()).isEqualTo("APPROVED");
        assertStartDate(problem(creator.issue(tooLate), 422, "QUOTE_START_DATE_PASSED"));
    }

    @Test
    void S31_AC2_the_other_errors_of_a_review_come_first() {
        String approved = waitingQuote("2026-12-24");
        reviewer.reviewed(approved, "APPROVED");
        String rejected = waitingQuote("2026-12-24");
        reviewer.reviewed(rejected, "REJECTED");
        String ready = readyQuote("2026-12-24");
        String issued = readyQuote("2026-12-24");
        creator.issued(issued);
        String waiting = waitingQuote("2026-12-24");

        setTime(MIDNIGHT);

        assertReviewRejected(reviewer, issued, "APPROVED", 409, "QUOTE_ALREADY_ISSUED");
        assertReviewRejected(reviewer, approved, "REJECTED", 409, "QUOTE_ALREADY_REVIEWED");
        assertReviewRejected(reviewer, rejected, "APPROVED", 409, "QUOTE_ALREADY_REVIEWED");
        assertReviewRejected(reviewer, ready, "APPROVED", 422, "REVIEW_NOT_REQUIRED");
        assertThat(fieldsAndCodes(problem(reviewer.review(waiting, Map.of()), 400, "VALIDATION_FAILED")))
                .containsExactly("comment REQUIRED", "decision REQUIRED");
        assertReviewRejected(reviewer, waiting, "APPROVED", 422, "QUOTE_START_DATE_PASSED");
        // The day after its last valid day, both dates have passed.
        setTime("2027-01-23T23:00:00Z");
        assertThat(assertReviewRejected(reviewer, waiting, "APPROVED", 422, "QUOTE_EXPIRED").path("params"))
                .isEqualTo(JSON.readTree("{\"validUntil\": \"2027-01-23\"}"));
        assertReviewRejected(creator, waiting, "APPROVED", 422, "QUOTE_EXPIRED");
    }

    // S31_AC3

    @ParameterizedTest
    @CsvSource({"2026-12-28, 2026-12-28", "2027-01-23, 2027-01-23", "2027-01-24, 2027-01-24", "2027-01-25, 2027-01-24",
        "2027-02-23, 2027-01-24"})
    void S31_AC3_the_last_day_to_issue_is_the_earlier_of_both_dates(String startDate, String issueBy) {
        setTime("2026-12-25T09:00:00Z");
        for (String value : List.of("300000.00", "600000.00")) {
            JsonNode created = creator.created("Issue by Bar", "RESTAURANT", value, startDate);
            assertThat(created.path("validUntil").asString()).isEqualTo("2027-01-24");
            assertIssueBy(created, issueBy);
            assertThat(creator.open(id(created))).isEqualTo(created);
        }
    }

    // S31_AC4

    @Test
    void S31_AC4_S31_AC3_only_another_agent_can_review_and_only_while_the_quote_waits() {
        JsonNode created = creator.created("Own Bar", "RESTAURANT", "600000.00", "2027-02-01");
        String quote = id(created);
        assertThat(created.path("status").asString()).isEqualTo("PENDING_REVIEW");
        assertCanReview(created, false);
        assertCanReview(creator.open(quote), false);
        assertReviewRejected(creator, quote, "APPROVED", 422, "REVIEWER_IS_CREATOR");
        assertCanReview(reviewer.open(quote), true);

        JsonNode approved = reviewer.reviewed(quote, "APPROVED");
        assertCanReview(approved, false);
        assertIssueBy(approved, "2027-01-23");
        assertThat(reviewer.open(quote)).isEqualTo(approved);

        creator.issued(quote);
        assertCanReview(reviewer.open(quote), false);
        assertIssueBy(reviewer.open(quote), null);

        String second = waitingQuote("2027-02-01");
        assertCanReview(reviewer.open(second), true);
        JsonNode rejected = reviewer.reviewed(second, "REJECTED");
        assertCanReview(rejected, false);
        assertIssueBy(rejected, null);

        String needsNone = readyQuote("2027-02-01");
        assertCanReview(creator.open(needsNone), false);
        assertCanReview(reviewer.open(needsNone), false);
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

    private static JsonNode assertReviewRejected(ReviewApi agent, String quote, String decision, int status, String code) {
        List<Object> before = database.stored(quote);

        JsonNode problem = problem(agent.review(quote, decision, "Too late"), status, code);

        assertThat(database.stored(quote)).isEqualTo(before);
        return problem;
    }

    private static void assertStartDate(JsonNode problem) {
        assertThat(problem.path("params")).isEqualTo(JSON.readTree("{\"startDate\": \"2026-12-24\"}"));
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
