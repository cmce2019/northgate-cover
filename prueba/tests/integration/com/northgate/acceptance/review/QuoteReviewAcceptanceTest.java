package com.northgate.acceptance.review;

import static com.northgate.acceptance.review.ReviewApi.JSON;
import static com.northgate.acceptance.review.ReviewApi.body;
import static com.northgate.acceptance.review.ReviewApi.fieldsAndCodes;
import static com.northgate.acceptance.review.ReviewApi.id;
import static com.northgate.acceptance.review.ReviewApi.newKey;
import static com.northgate.acceptance.review.ReviewApi.ok;
import static com.northgate.acceptance.review.ReviewApi.problem;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.time.Instant;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

/** Two agents use the API with its delivered configuration and the same database, from 23 December 2026. */
class QuoteReviewAcceptanceTest {

    private static final String LAST_VALID_DAY = "2027-01-22T22:59:59Z";
    private static final String DAY_AFTER = "2027-01-22T23:00:00Z";
    private static final String HIGH_VALUE = "{\"code\": \"HIGH_VALUE\", \"threshold\": \"1000000.00\"}";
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

    // R07_AC1

    static Stream<Arguments> rule() {
        String none = "[]";
        String value = "[" + HIGH_VALUE + "]";
        String risk = "[" + HIGH_RISK + "]";
        return Stream.of(
                Arguments.of("OFFICE", "1000000.00", none), Arguments.of("RETAIL_SHOP", "1000000.00", none),
                Arguments.of("OFFICE", "1000000.01", value), Arguments.of("RETAIL_SHOP", "1000000.01", value),
                Arguments.of("RESTAURANT", "500000.00", none), Arguments.of("WORKSHOP", "500000.00", none),
                Arguments.of("RESTAURANT", "500000.01", risk), Arguments.of("WORKSHOP", "500000.01", risk),
                Arguments.of("RESTAURANT", "1000000.00", risk), Arguments.of("WORKSHOP", "1000000.00", risk),
                Arguments.of("WORKSHOP", "1500000.00", "[" + HIGH_VALUE + ", " + HIGH_RISK + "]"));
    }

    @ParameterizedTest(name = "{0} {1}")
    @MethodSource("rule")
    void R07_AC1_a_large_or_risky_quote_has_its_reasons(String type, String insuredValue, String reasons) {
        JsonNode quote = creator.created("Rule " + type, type, insuredValue, "2026-12-23");

        assertThat(quote.path("reviewReasons")).isEqualTo(JSON.readTree(reasons));
        assertThat(quote.path("status").asString()).isEqualTo("[]".equals(reasons) ? "READY" : "PENDING_REVIEW");
        assertThat(quote.has("review")).as("no review yet").isFalse();
        assertThat(creator.open(id(quote))).isEqualTo(quote);
    }

    @Test
    void R07_AC1_a_value_outside_the_limits_keeps_its_error() {
        JsonNode problem = problem(
                creator.create("Too large", "WORKSHOP", "2000000.01", "2026-12-23"), 422, "INSURED_VALUE_OUT_OF_RANGE");

        assertThat(fieldsAndCodes(problem)).containsExactly("insuredValue OUT_OF_RANGE");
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
    }

    @Test
    void R07_AC3_a_rejected_quote_is_never_issued() {
        String quote = creator.quoteP("Rejected Bar");
        reviewer.reviewed(quote, "REJECTED");
        List<Object> before = database.stored(quote);

        problem(creator.issue(quote), 422, "QUOTE_REJECTED");
        // Its start date and its last valid day have passed too.
        setTime("2027-02-05T09:00:00Z");
        problem(creator.issue(quote), 422, "QUOTE_REJECTED");

        assertThat(database.stored(quote)).isEqualTo(before);
    }

    @Test
    void R07_AC3_an_issued_quote_counts_before_an_expired_one() {
        String quote = creator.quoteP("Issued Bar");
        reviewer.reviewed(quote, "APPROVED");
        creator.issued(quote);
        List<Object> before = database.stored(quote);

        setTime("2027-02-05T09:00:00Z");

        problem(creator.issue(quote), 409, "QUOTE_ALREADY_ISSUED");
        assertThat(database.stored(quote)).isEqualTo(before);
    }

    @Test
    void R07_AC3_waiting_for_review_counts_last() {
        String quote = id(creator.created("Late Bar", "RESTAURANT", "600000.00", "2026-12-24"));
        List<Object> before = database.stored(quote);

        setTime("2026-12-24T09:00:00Z");
        problem(creator.issue(quote), 422, "QUOTE_REVIEW_PENDING");
        setTime("2026-12-25T09:00:00Z");
        problem(creator.issue(quote), 422, "QUOTE_START_DATE_PASSED");
        setTime(DAY_AFTER);
        problem(creator.issue(quote), 422, "QUOTE_EXPIRED");

        assertThat(database.stored(quote)).isEqualTo(before);
    }

    // R07_AC4

    @ParameterizedTest
    @CsvSource({"APPROVED, READY", "REJECTED, REJECTED"})
    void R07_AC4_another_agent_decides_with_a_comment(String decision, String status) {
        JsonNode quote = creator.created("Decided Workshop", "WORKSHOP", "1500000.00", "2027-02-01");
        assertThat(quote.path("issueBy").asString("")).isEqualTo("2027-01-22");
        assertThat(quote.path("canReview").asBoolean(true)).as("the creator asks").isFalse();
        List<Map<String, String>> reasons = database.reasons(id(quote));
        assertThat(reasons).hasSize(2);
        reviewer.setTime("2026-12-24T10:30:45.654321987Z");

        HttpResponse<String> response = reviewer.review(id(quote), decision, "Seen on site: Ñ & <b>");

        JsonNode reviewed = ok(response);
        String reviewedAt = reviewed.path("review").path("reviewedAt").asString();
        assertThat(reviewedAt).endsWith("Z");
        assertThat(Instant.parse(reviewedAt)).isEqualTo(Instant.parse("2026-12-24T10:30:45.654321Z"));
        ObjectNode expected = quote.deepCopy().asObject();
        expected.put("status", status);
        if ("REJECTED".equals(status)) {
            // There is no last day to issue it any more (S31_AC3).
            expected.remove("issueBy");
        }
        expected.set("review", JSON.readTree("""
                {"decision": "%s", "comment": "Seen on site: Ñ & <b>", "reviewedBy": {"id": "agent-b", "name": "Agent A"},
                 "reviewedAt": "%s"}
                """.formatted(decision, reviewedAt)));
        assertThat(reviewed).isEqualTo(expected);
        assertThat(creator.open(id(quote))).isEqualTo(expected);
        assertThat(response.headers().allValues("Cache-Control")).containsExactly("no-store");
        assertThat(database.reasons(id(quote))).as("the reasons are not written again").isEqualTo(reasons);
    }

    @ParameterizedTest
    @ValueSource(strings = {"APPROVED", "REJECTED"})
    void R07_AC4_the_creator_cannot_review(String decision) throws SQLException {
        String quote = creator.quoteP("Own Bar");
        // The ID decides, never the name.
        database.execute("update quote set created_by_name = 'Another name' where id = ?::uuid", quote);
        List<Object> before = database.stored(quote);

        problem(creator.review(quote, decision, "I like my own quote"), 422, "REVIEWER_IS_CREATOR");

        assertThat(database.stored(quote)).isEqualTo(before);
        assertThat(creator.statusOf(quote)).isEqualTo("PENDING_REVIEW");
    }

    @Test
    void R07_AC4_the_database_keeps_a_review_complete() {
        String quote = creator.quoteP("Checked Bar");
        String all = "review_comment = 'c', reviewed_by_id = 'agent-b', reviewed_by_name = 'Agent B', reviewed_at = now()";

        for (String change : List.of("review_status = 'OTHER'", "review_status = 'APPROVED'",
                "review_status = 'REJECTED', review_comment = 'c', reviewed_by_id = 'agent-b', reviewed_by_name = 'Agent B'",
                all, "review_status = 'NOT_REQUIRED', " + all, "review_comment = 'c'")) {
            assertSqlState("23514", "update quote set " + change + " where id = ?::uuid", quote);
        }
        assertSqlState("23505", "insert into quote_review_reason (id, quote_id, code, threshold)"
                + " values (gen_random_uuid(), ?::uuid, 'HIGH_RISK_BUSINESS', 1.00)", quote);
        assertSqlState("23503", "insert into quote_review_reason (id, quote_id, code, threshold)"
                + " values (gen_random_uuid(), ?::uuid, 'HIGH_VALUE', 1.00)", UUID.randomUUID().toString());
    }

    // R07_AC5

    static Stream<Arguments> wrongFields() {
        Stream<Arguments> empty = Stream.of("decision", "comment")
                .flatMap(field -> Stream.of("missing", "null", "", "   ").map(value -> Arguments.of(field, value, "REQUIRED")));
        return Stream.concat(empty, Stream.of(
                Arguments.of("decision", "MAYBE", "INVALID_VALUE"),
                Arguments.of("decision", "approved", "INVALID_VALUE"),
                Arguments.of("comment", "c".repeat(501), "TOO_LONG"),
                Arguments.of("comment", "  " + "c".repeat(501) + "  ", "TOO_LONG"),
                Arguments.of("comment", "Bad\u0000comment", "INVALID_FORMAT"),
                Arguments.of("comment", "Bad\u0007comment", "INVALID_FORMAT"),
                Arguments.of("comment", "Bad\u001fcomment", "INVALID_FORMAT"),
                Arguments.of("comment", "Bad\u007fcomment", "INVALID_FORMAT"),
                Arguments.of("comment", "First line\nBad\u001bcomment", "INVALID_FORMAT")));
    }

    @ParameterizedTest(name = "{index} {0} {2}")
    @MethodSource("wrongFields")
    void R07_AC5_a_wrong_field_has_its_code(String field, String value, String code) {
        String quote = creator.quoteP("Wrong Bar");
        Map<String, Object> request = new HashMap<>(Map.of("decision", "APPROVED", "comment", "Good"));
        switch (value) {
            case "missing" -> request.remove(field);
            case "null" -> request.put(field, null);
            default -> request.put(field, value);
        }

        assertInvalid(quote, request, field + " " + code);
    }

    /** Without the field ({@code null}) or with an empty one. */
    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "  "})
    void S40_AC1_a_review_without_a_comment_stores_nothing(String comment) {
        String quote = creator.quoteP("No Comment Bar");

        assertInvalid(quote, comment == null ? Map.of("decision", "APPROVED") : Map.of("decision", "APPROVED", "comment", comment),
                "comment REQUIRED");

        assertThat(ok(reviewer.review(quote, "APPROVED", "Seen on site")).path("status").asString()).isEqualTo("READY");
    }

    @Test
    void R07_AC5_all_wrong_fields_come_in_one_answer() {
        String quote = creator.quoteP("Very wrong Bar");

        assertInvalid(quote, Map.of(), "comment REQUIRED", "decision REQUIRED");
        assertInvalid(quote, Map.of("decision", "MAYBE", "comment", "c".repeat(501)),
                "comment TOO_LONG", "decision INVALID_VALUE");
        assertInvalid(quote, Map.of("decision", "approved", "comment", "Bad\u0000comment"),
                "comment INVALID_FORMAT", "decision INVALID_VALUE");
    }

    @Test
    void R07_AC5_a_comment_of_500_characters_with_lines_is_stored_without_the_outer_spaces() {
        String quote = creator.quoteP("Long Bar");
        String start = "First line\nSecond\tline\r\nÑandú ";
        String comment = start + "c".repeat(500 - start.length());
        assertThat(comment).hasSize(500);

        JsonNode reviewed = ok(reviewer.review(quote, "APPROVED", "  " + comment + "  "));

        assertThat(reviewed.path("review").path("comment").asString()).isEqualTo(comment);
        assertThat(creator.open(quote)).isEqualTo(reviewed);
        assertThat(database.quote(quote)).containsEntry("review_comment", comment);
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

    @Test
    void R07_AC5_a_quote_without_reasons_has_no_review() {
        String quote = id(creator.created("Small Office", "OFFICE", "300000.00", "2027-02-01"));

        assertRejected(reviewer, quote, "APPROVED", 422, "REVIEW_NOT_REQUIRED");
        assertRejected(creator, quote, "REJECTED", 422, "REVIEW_NOT_REQUIRED");
        setTime(DAY_AFTER);
        assertRejected(creator, quote, "APPROVED", 422, "REVIEW_NOT_REQUIRED");
    }

    @Test
    void R07_AC5_an_issued_quote_is_not_reviewed_again() {
        String approved = creator.quoteP("Issued after review");
        reviewer.reviewed(approved, "APPROVED");
        String ready = id(creator.created("Issued without review", "OFFICE", "300000.00", "2027-02-01"));

        for (String quote : List.of(approved, ready)) {
            creator.issued(quote);
            assertRejected(reviewer, quote, "REJECTED", 409, "QUOTE_ALREADY_ISSUED");
        }
        setTime(DAY_AFTER);
        assertRejected(creator, approved, "REJECTED", 409, "QUOTE_ALREADY_ISSUED");
    }

    @Test
    void R07_AC5_an_unknown_quote_is_not_found_and_the_format_counts_first() {
        String unknown = UUID.randomUUID().toString();

        problem(reviewer.review(unknown, "APPROVED", "Good"), 404, "QUOTE_NOT_FOUND");
        assertThat(fieldsAndCodes(problem(reviewer.review(unknown, Map.of()), 400, "VALIDATION_FAILED")))
                .containsExactly("comment REQUIRED", "decision REQUIRED");
        assertThat(fieldsAndCodes(problem(reviewer.review("not-a-uuid", "APPROVED", "Good"), 400, "VALIDATION_FAILED")))
                .containsExactly("quoteId INVALID_VALUE");
        // Also before the state of the quote.
        String reviewed = creator.quoteP("Format Bar");
        reviewer.reviewed(reviewed, "APPROVED");
        problem(reviewer.review(reviewed, "MAYBE", "Good"), 400, "VALIDATION_FAILED");
    }

    @Test
    void R07_AC5_S31_AC2_a_quote_whose_start_date_passed_is_neither_reviewed_nor_issued() {
        String quote = id(creator.created("Started Bar", "RESTAURANT", "600000.00", "2026-12-24"));

        setTime("2026-12-26T09:00:00Z");

        assertRejected(reviewer, quote, "APPROVED", 422, "QUOTE_START_DATE_PASSED");
        assertRejected(creator, quote, "APPROVED", 422, "QUOTE_START_DATE_PASSED");
        problem(creator.issue(quote), 422, "QUOTE_START_DATE_PASSED");
    }

    // R07_AC6

    @Test
    void R07_AC6_an_approval_on_the_last_valid_day_does_not_extend_it() {
        String issuedInTime = creator.quoteP("Last day Bar");
        String tooLate = creator.quoteP("Too late Bar");
        setTime(LAST_VALID_DAY);
        for (String quote : List.of(issuedInTime, tooLate)) {
            assertThat(creator.statusOf(quote)).isEqualTo("PENDING_REVIEW");
            JsonNode approved = reviewer.reviewed(quote, "APPROVED");
            assertThat(approved.path("validUntil").asString()).isEqualTo("2027-01-22");
            assertThat(approved.path("status").asString()).isEqualTo("READY");
        }
        creator.issued(issuedInTime);

        setTime(DAY_AFTER);

        JsonNode expired = creator.open(tooLate);
        assertThat(expired.path("status").asString()).isEqualTo("EXPIRED");
        assertThat(expired.path("validUntil").asString()).isEqualTo("2027-01-22");
        assertThat(expired.path("review").path("decision").asString()).isEqualTo("APPROVED");
        List<Object> before = database.stored(tooLate);
        assertLastValidDay(problem(creator.issue(tooLate), 422, "QUOTE_EXPIRED"));
        assertThat(database.stored(tooLate)).isEqualTo(before);
    }

    @Test
    void R07_AC6_an_expired_quote_is_not_reviewed_by_anybody() {
        String quote = creator.quoteP("Forgotten Bar");

        setTime(DAY_AFTER);

        assertThat(creator.statusOf(quote)).isEqualTo("EXPIRED");
        assertLastValidDay(assertRejected(reviewer, quote, "APPROVED", 422, "QUOTE_EXPIRED"));
        assertLastValidDay(assertRejected(reviewer, quote, "REJECTED", 422, "QUOTE_EXPIRED"));
        // Before the check of the creator.
        assertLastValidDay(assertRejected(creator, quote, "APPROVED", 422, "QUOTE_EXPIRED"));
    }

    @Test
    void R07_AC6_a_rejected_quote_stays_rejected() {
        String quote = creator.quoteP("Rejected for ever Bar");
        reviewer.reviewed(quote, "REJECTED");

        for (String now : List.of(LAST_VALID_DAY, DAY_AFTER, "2028-01-01T00:00:00Z")) {
            setTime(now);
            assertThat(creator.statusOf(quote)).as(now).isEqualTo("REJECTED");
        }
    }

    // Helpers

    private static void setTime(String instant) {
        creator.setTime(instant);
        reviewer.setTime(instant);
    }

    private static void assertInvalid(String quote, Map<String, ?> request, String... fieldsAndCodes) {
        List<Object> before = database.stored(quote);

        JsonNode problem = problem(reviewer.review(quote, request), 400, "VALIDATION_FAILED");

        assertThat(fieldsAndCodes(problem)).containsExactly(fieldsAndCodes);
        assertThat(database.stored(quote)).isEqualTo(before);
    }

    private static JsonNode assertRejected(ReviewApi agent, String quote, String decision, int status, String code) {
        List<Object> before = database.stored(quote);

        JsonNode problem = problem(agent.review(quote, decision, "Another comment"), status, code);

        assertThat(database.stored(quote)).isEqualTo(before);
        return problem;
    }

    private static void assertLastValidDay(JsonNode problem) {
        assertThat(problem.path("params")).isEqualTo(JSON.readTree("{\"validUntil\": \"2027-01-22\"}"));
    }

    private static void assertSqlState(String state, String sql, String id) {
        Throwable rejected = catchThrowable(() -> database.execute(sql, id));
        assertThat(rejected).as(sql).isInstanceOfSatisfying(SQLException.class,
                error -> assertThat(error.getSQLState()).as(sql).isEqualTo(state));
    }
}
