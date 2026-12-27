package com.northgate.acceptance.review;

import static com.northgate.acceptance.review.ReviewApi.JSON;
import static com.northgate.acceptance.review.ReviewApi.fieldsAndCodes;
import static com.northgate.acceptance.review.ReviewApi.id;
import static com.northgate.acceptance.review.ReviewApi.ok;
import static com.northgate.acceptance.review.ReviewApi.problem;
import static org.assertj.core.api.Assertions.assertThat;

import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Comparator;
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

/** Every test starts without quotes, on 23 December 2026. */
class QuoteListAcceptanceTest {

    private static final List<String> STATUSES =
            List.of("READY", "PENDING_REVIEW", "REJECTED", "EXPIRED", "START_DATE_PASSED", "ISSUED");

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

    @Test
    void R07_AC8_each_status_returns_the_quotes_that_show_it_on_every_day() {
        Map<String, String> firstDay = quotesOfEveryKind("22 January");
        setTime("2026-12-24T09:00:00Z");
        Map<String, String> secondDay = quotesOfEveryKind("23 January");
        List<String> all = new ArrayList<>(firstDay.values());
        all.addAll(secondDay.values());

        for (String now : List.of("2026-12-24T09:00:00Z", "2026-12-28T22:59:59Z", "2026-12-28T23:00:00Z", "2027-01-22T08:00:00Z",
                "2027-01-22T22:59:59Z", "2027-01-22T23:00:00Z", "2027-01-23T08:00:00Z", "2027-01-23T23:00:00Z")) {
            setTime(now);
            for (String status : STATUSES) {
                JsonNode page = list("?status=" + status);
                List<String> expected = all.stream().filter(quote -> creator.statusOf(quote).equals(status)).toList();
                assertThat(ids(page)).as("%s at %s", status, now).containsExactlyInAnyOrderElementsOf(expected);
                assertThat(page.path("totalItems").asInt()).as("%s at %s", status, now).isEqualTo(expected.size());
                assertThat(page.path("items").valueStream().map(item -> item.path("status").asString()))
                        .as("%s at %s", status, now).allMatch(status::equals);
            }
            JsonNode everything = list("");
            assertThat(ids(everything)).as(now).containsExactlyInAnyOrderElementsOf(all);
            everything.path("items").forEach(item ->
                    assertThat(item.path("status").asString()).as(now).isEqualTo(creator.statusOf(id(item))));
        }

        // Not only the same answer twice: the exact quotes on the day after the first ones expire.
        setTime("2027-01-22T23:00:00Z");
        assertThat(ids(list("?status=EXPIRED"))).containsExactlyInAnyOrder(
                firstDay.get("ready"), firstDay.get("waiting"), firstDay.get("approved"), firstDay.get("starts on 28 December"));
        assertThat(ids(list("?status=READY"))).containsExactlyInAnyOrder(secondDay.get("ready"), secondDay.get("approved"));
        assertThat(ids(list("?status=PENDING_REVIEW"))).containsExactly(secondDay.get("waiting"));
        assertThat(ids(list("?status=START_DATE_PASSED"))).containsExactly(secondDay.get("starts on 28 December"));
        assertThat(ids(list("?status=REJECTED"))).containsExactlyInAnyOrder(firstDay.get("rejected"), secondDay.get("rejected"));
        assertThat(ids(list("?status=ISSUED"))).containsExactlyInAnyOrder(firstDay.get("issued"),
                firstDay.get("issued after review"), secondDay.get("issued"), secondDay.get("issued after review"));
    }

    @Test
    void R07_AC8_pages_have_every_quote_once_newest_first() {
        List<JsonNode> created = create45Quotes();
        List<String> newestFirst = created.stream()
                .sorted(Comparator.comparing((JsonNode quote) -> quote.path("createdAt").asString())
                        .thenComparing(ReviewApi::id).reversed())
                .map(ReviewApi::id).toList();

        List<String> listed = new ArrayList<>();
        for (int page = 0; page < 3; page++) {
            JsonNode answer = list("?page=" + page + "&size=20");
            assertThat(answer.path("items").size()).as("page %s", page).isEqualTo(page == 2 ? 5 : 20);
            assertPage(answer, page, 20, 45, 3);
            listed.addAll(ids(answer));
        }
        assertThat(listed).containsExactlyElementsOf(newestFirst);

        JsonNode byDefault = list("");
        assertPage(byDefault, 0, 20, 45, 3);
        assertThat(ids(byDefault)).containsExactlyElementsOf(newestFirst.subList(0, 20));
        assertThat(ids(list("?page=1"))).containsExactlyElementsOf(newestFirst.subList(20, 40));
        assertThat(ids(list("?size=100"))).containsExactlyElementsOf(newestFirst);
        JsonNode single = list("?page=44&size=1");
        assertPage(single, 44, 1, 45, 45);
        assertThat(ids(single)).containsExactly(newestFirst.getLast());

        for (String status : List.of("", "&status=READY")) {
            for (int page : List.of(3, 4, Integer.MAX_VALUE)) {
                JsonNode after = list("?page=" + page + status);
                assertPage(after, page, 20, 45, 3);
                assertThat(after.path("items").isArray()).isTrue();
                assertThat(after.path("items").size()).isZero();
            }
        }
        assertThat(list("?page=" + Integer.MAX_VALUE + "&size=100").path("items").size()).isZero();
    }

    @Test
    void R07_AC8_no_quotes_give_an_empty_page() {
        for (String query : List.of("", "?status=PENDING_REVIEW", "?page=" + Integer.MAX_VALUE)) {
            JsonNode page = list(query);
            assertThat(page.path("items").isArray()).as(query).isTrue();
            assertThat(page.path("items").size()).as(query).isZero();
            assertThat(page.path("totalItems").asInt(-1)).as(query).isZero();
        }
    }

    @ParameterizedTest
    @CsvSource({
        "size=0,      size OUT_OF_RANGE",
        "size=101,    size OUT_OF_RANGE",
        "page=-1,     page OUT_OF_RANGE",
        "size=abc,    size INVALID_VALUE",
        "status=OTHER, status INVALID_VALUE"
    })
    void R07_AC8_a_wrong_parameter_has_its_code(String query, String error) {
        assertThat(fieldsAndCodes(problem(creator.get("/api/v1/quotes?" + query), 400, "VALIDATION_FAILED")))
                .containsExactly(error);
    }

    @ParameterizedTest
    @ValueSource(strings = {"0, OUT_OF_RANGE", "101, OUT_OF_RANGE", "abc, INVALID_VALUE"})
    void R07_AC8_all_wrong_parameters_come_in_one_answer(String sizeAndCode) {
        String[] parts = sizeAndCode.split(", ");

        JsonNode problem = problem(
                creator.get("/api/v1/quotes?page=-1&status=OTHER&size=" + parts[0]), 400, "VALIDATION_FAILED");

        assertThat(fieldsAndCodes(problem))
                .containsExactly("page OUT_OF_RANGE", "size " + parts[1], "status INVALID_VALUE");
    }

    // Helpers

    /** Creates one quote for each way to get to a status today. All but one start late enough to be issued on any of the days. */
    private static Map<String, String> quotesOfEveryKind(String lastValidDay) {
        String start = "2027-02-10";
        String ready = id(creator.created("Ready " + lastValidDay, "OFFICE", "1000000.00", start));
        String waiting = id(creator.created("Waiting " + lastValidDay, "WORKSHOP", "1500000.00", start));
        String approved = id(creator.created("Approved " + lastValidDay, "WORKSHOP", "1500000.00", start));
        String rejected = id(creator.created("Rejected " + lastValidDay, "RESTAURANT", "500000.01", start));
        String issued = id(creator.created("Issued " + lastValidDay, "OFFICE", "300000.00", start));
        String issuedAfterReview = id(creator.created("Reviewed " + lastValidDay, "OFFICE", "1000000.01", start));
        String startsSoon = id(creator.created("Starts soon " + lastValidDay, "OFFICE", "300000.00", "2026-12-28"));
        reviewer.reviewed(approved, "APPROVED");
        reviewer.reviewed(rejected, "REJECTED");
        reviewer.reviewed(issuedAfterReview, "APPROVED");
        creator.issued(issued);
        creator.issued(issuedAfterReview);
        return Map.of("ready", ready, "waiting", waiting, "approved", approved, "rejected", rejected, "issued", issued,
                "issued after review", issuedAfterReview, "starts on 28 December", startsSoon);
    }

    /** Fifteen at each of three instants, so the ID decides the order of many of them. Not created in the order of time. */
    private static List<JsonNode> create45Quotes() {
        List<JsonNode> created = new ArrayList<>();
        for (String now : List.of("2026-12-23T10:00:00.000002Z", "2026-12-23T10:00:00.000003Z", "2026-12-23T10:00:00.000001Z")) {
            creator.setTime(now);
            for (int i = 0; i < 15; i++) {
                created.add(creator.created("Page Office " + created.size(), "OFFICE", "10000.00", "2026-12-23"));
            }
        }
        return created;
    }

    private static JsonNode list(String query) {
        return ok(creator.get("/api/v1/quotes" + query));
    }

    private static List<String> ids(JsonNode page) {
        return page.path("items").valueStream().map(ReviewApi::id).toList();
    }

    private static void assertPage(JsonNode answer, int page, int size, int totalItems, int totalPages) {
        assertThat(List.of(answer.path("page").asInt(-1), answer.path("size").asInt(-1),
                answer.path("totalItems").asInt(-1), answer.path("totalPages").asInt(-1)))
                .as("page, size, totalItems, totalPages").containsExactly(page, size, totalItems, totalPages);
    }

    private static void setTime(String instant) {
        creator.setTime(instant);
        reviewer.setTime(instant);
    }
}
