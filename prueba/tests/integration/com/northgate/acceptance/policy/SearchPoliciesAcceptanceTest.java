package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.PolicyClient.JSON;
import static com.northgate.acceptance.policy.PolicyClient.body;
import static com.northgate.acceptance.policy.PolicyClient.fieldsAndCodes;
import static com.northgate.acceptance.policy.PolicyClient.problem;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.policy.CancellationClient.Cancellation;
import com.northgate.app.NorthgateApplication;
import java.net.URLEncoder;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import tools.jackson.databind.JsonNode;

/**
 * The running API, from 23 December 2026. Uses only HTTP and SQL. A policy cannot be deleted, so each test searches for
 * business names that no other test uses.
 */
@SpringBootTest(
        classes = {NorthgateApplication.class, PolicyClock.Replacement.class},
        webEnvironment = WebEnvironment.RANDOM_PORT)
class SearchPoliciesAcceptanceTest {

    private static final String TODAY = "2026-12-23";
    private static final PolicyDatabase DATABASE = new PolicyDatabase();

    @LocalServerPort
    int port;

    @Autowired
    PolicyClock clock;

    private PolicyClient api;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        DATABASE.properties().forEach((name, value) -> registry.add(name, () -> value));
    }

    @BeforeEach
    void start() {
        clock.set(PolicyClock.START);
        api = new PolicyClient(port);
    }

    // R06_AC1

    @Test
    void R06_AC1_part_of_the_name_or_the_number_finds_the_policy_in_any_case() {
        DATABASE.query("select setval('policy_number_seq', 122)");
        String corner = issue("Corner Shop");
        String other = issue("Harbour Office");
        assertThat(api.openPolicy(corner).path("number").asString()).isEqualTo("NC-000123");

        for (String text : List.of("corner", "NER SH", "CORNER SHOP", "000123", "nc-0001", "NC-000123", "  corner  ", " 000123 ")) {
            JsonNode page = search(q(text) + "&size=100");
            assertThat(ids(page)).as(text).contains(corner);
            // Policies of other tests can have a number that contains the text, but nothing else can be here.
            String part = text.strip().toLowerCase(Locale.ROOT);
            assertThat(page.path("items").valueStream()).as(text).allMatch(item ->
                    (item.path("businessName").asString() + "\n" + item.path("number").asString())
                            .toLowerCase(Locale.ROOT).contains(part));
        }
        assertThat(ids(search(q("corner")))).containsExactly(corner);
        assertThat(ids(search(q("000123")))).containsExactly(corner);
        assertThat(ids(search(q("bour off")))).containsExactly(other);
        assertThat(ids(search(q("Corner  Shop")))).isEmpty();
        assertThat(ids(search(q("CornerShop")))).isEmpty();
        // The text is one part, in one of the two fields.
        assertThat(ids(search(q("Corner Shop NC-000123")))).isEmpty();
    }

    @Test
    void R06_AC1_a_page_has_exactly_the_fields_of_the_contract() {
        String id = issue("Fields Shop");
        String number = api.openPolicy(id).path("number").asString();

        // The whole body, so nothing else of the policy is there.
        assertThat(search(q("fields shop"))).isEqualTo(JSON.readTree("""
                {"items": [{"id": "%s", "number": "%s", "businessName": "Fields Shop", "businessType": "RETAIL_SHOP",
                   "status": "ACTIVE", "termStart": "2026-12-23", "termEnd": "2027-12-22"}],
                 "page": 0, "size": 20, "totalItems": 1, "totalPages": 1}
                """.formatted(id, number)));
    }

    @Test
    void R06_AC1_no_text_or_a_blank_one_gives_all_policies() {
        issue("Blank Shop One");
        issue("Blank Shop Two");
        int all = Integer.parseInt(DATABASE.query("select count(*) as total from policy").getFirst().get("total"));

        for (String query : List.of("", "?q=", "?q=%20", "?q=%20%20%20")) {
            assertThat(search(query).path("totalItems").asInt()).as(query).isEqualTo(all);
        }
    }

    @Test
    void R06_AC1_ignores_the_case_of_accented_letters_but_not_the_accents() {
        String accented = issue("ÉCLAIR Accent");
        String plain = issue("Eclair Without");

        assertThat(ids(search(q("éclair")))).containsExactly(accented);
        assertThat(ids(search(q("Éclair")))).containsExactly(accented);
        assertThat(ids(search(q("eclair")))).containsExactly(plain);
    }

    @Test
    void R06_AC1_a_text_of_200_characters_is_accepted() {
        String name = "Long " + "x".repeat(195);
        String id = issue(name);

        assertThat(name).hasSize(200);
        assertThat(ids(search(q(name)))).containsExactly(id);
        // The outer spaces do not count for the length either.
        assertThat(ids(search(q("  " + name + "  ")))).containsExactly(id);
    }

    // R06_AC2

    @Test
    void R06_AC2_each_status_finds_the_policies_that_have_it_that_day() {
        String plain = issue("Status Shop Plain");
        String cancelled = issue("Status Shop Cancelled");
        String later = issue("Status Shop Later", "2027-01-10");
        HttpResponse<String> cancellation = new CancellationClient(port).cancel(
                cancelled, 0, new Cancellation("2027-06-06", "Shop closed"));
        assertThat(cancellation.statusCode()).as(cancellation.body()).isEqualTo(200);
        List<String> none = List.of();

        // Midnight in Madrid is 23:00 UTC of the day before.
        assertStatuses("2026-12-23T09:15:30Z", List.of(plain, later), List.of(cancelled), none);
        assertStatuses("2027-06-05T23:00:00Z", List.of(plain, later), List.of(cancelled), none);
        assertStatuses("2027-12-22T09:00:00Z", List.of(plain, later), List.of(cancelled), none);
        assertStatuses("2027-12-22T22:59:59Z", List.of(plain, later), List.of(cancelled), none);
        assertStatuses("2027-12-22T23:00:00Z", List.of(later), List.of(cancelled), List.of(plain));
        assertStatuses("2027-12-23T09:00:00Z", List.of(later), List.of(cancelled), List.of(plain));
        // The term of the last one ends on 9 January.
        assertStatuses("2028-01-09T22:59:59Z", List.of(later), List.of(cancelled), List.of(plain));
        assertStatuses("2028-01-09T23:00:00Z", none, List.of(cancelled), List.of(plain, later));
    }

    @Test
    void R06_AC2_status_and_text_together_return_only_what_meets_both() {
        String active = issue("Both Bakery Active");
        String cancelled = issue("Both Bakery Cancelled");
        issue("Both Butcher Active");
        assertThat(new CancellationClient(port).cancel(cancelled, 0, new Cancellation("2027-06-06", "Shop closed")).statusCode())
                .isEqualTo(200);

        JsonNode page = search(q("both bakery") + "&status=ACTIVE");
        assertThat(ids(page)).containsExactly(active);
        assertThat(page.path("totalItems").asInt()).isEqualTo(1);
        assertThat(page.path("totalPages").asInt()).isEqualTo(1);
        assertThat(ids(search(q("both bakery") + "&status=CANCELLED"))).containsExactly(cancelled);
        assertThat(ids(search(q("both butcher") + "&status=CANCELLED"))).isEmpty();
        // The number is the other side of the "or" of the text, and the status counts for it too.
        String number = api.openPolicy(cancelled).path("number").asString();
        assertThat(ids(search(q(number) + "&status=CANCELLED"))).containsExactly(cancelled);
        assertThat(ids(search(q(number) + "&status=ACTIVE"))).isEmpty();
    }

    // R06_AC3

    @Test
    void R06_AC3_pages_have_every_policy_once_newest_first() {
        List<String> newestFirst = issue45("Page Shop");
        String query = q("page shop");

        List<String> listed = new ArrayList<>();
        for (int page = 0; page < 3; page++) {
            JsonNode answer = search(query + "&size=20&page=" + page);
            assertThat(answer.path("items").size()).as("page %s", page).isEqualTo(page == 2 ? 5 : 20);
            assertPage(answer, page, 20, 45, 3);
            listed.addAll(ids(answer));
        }
        assertThat(listed).containsExactlyElementsOf(newestFirst);

        JsonNode byDefault = search(query);
        assertPage(byDefault, 0, 20, 45, 3);
        assertThat(ids(byDefault)).containsExactlyElementsOf(newestFirst.subList(0, 20));
        assertThat(ids(search(query + "&size=100"))).containsExactlyElementsOf(newestFirst);
        JsonNode single = search(query + "&page=44&size=1");
        assertPage(single, 44, 1, 45, 45);
        assertThat(ids(single)).containsExactly(newestFirst.getLast());

        for (String status : List.of("", "&status=ACTIVE")) {
            for (int page : List.of(3, 4, Integer.MAX_VALUE)) {
                assertEmpty(search(query + status + "&page=" + page), page, 20, 45, 3);
            }
        }
        assertEmpty(search(query + "&size=100&page=" + Integer.MAX_VALUE), Integer.MAX_VALUE, 100, 45, 1);
    }

    @Test
    void R06_AC3_nothing_found_is_an_empty_page() {
        assertEmpty(search(q("nobody has this name")), 0, 20, 0, 0);
        assertEmpty(search(q("nobody has this name") + "&page=" + Integer.MAX_VALUE), Integer.MAX_VALUE, 20, 0, 0);
    }

    @Test
    void R06_AC3_all_wrong_parameters_come_in_one_answer() {
        JsonNode problem = problem(
                get(q("x".repeat(201)) + "&status=OTHER&page=-1&size=101"), 400, "VALIDATION_FAILED");

        assertThat(fieldsAndCodes(problem)).containsExactlyInAnyOrder(
                "q TOO_LONG", "status INVALID_VALUE", "page OUT_OF_RANGE", "size OUT_OF_RANGE");
    }

    @ParameterizedTest
    @CsvSource({
        "size=0,       size OUT_OF_RANGE",
        "size=101,     size OUT_OF_RANGE",
        "size=abc,     size INVALID_VALUE",
        "page=-1,      page OUT_OF_RANGE",
        "status=OTHER, status INVALID_VALUE"
    })
    void R06_AC3_a_wrong_parameter_has_its_code(String query, String error) {
        assertThat(fieldsAndCodes(problem(get("?" + query), 400, "VALIDATION_FAILED"))).containsExactly(error);
    }

    /** NUL, tab, line break, DEL and one of the second group of control characters. */
    @ParameterizedTest
    @ValueSource(strings = {"%00", "shop%00", "a%09b", "a%0Ab", "a%7Fb", "a%C2%85b"})
    void R06_AC3_a_control_character_in_the_text_is_rejected(String text) {
        assertThat(fieldsAndCodes(problem(get("?q=" + text), 400, "VALIDATION_FAILED"))).containsExactly("q INVALID_FORMAT");
    }

    // R06_AC4

    @Test
    void R06_AC4_the_special_characters_of_a_search_are_only_text() {
        String percent = issue("100% Shop");
        String underscore = issue("Shop_A");
        String backslash = issue("Back\\Shop");
        String exclamation = issue("Wow!");
        issue("Plain Shop");

        Map.of("%", percent, "_", underscore, "\\", backslash, "!", exclamation).forEach((text, id) ->
                assertThat(ids(search(q(text)))).as(text).containsExactly(id));
        Map.of("100% s", percent, "p_a", underscore, "k\\s", backslash, "w!", exclamation).forEach((text, id) ->
                assertThat(ids(search(q(text)))).as(text).containsExactly(id));
        for (String text : List.of("%%", "1%shop", "pl_in", "!%", "!_", "\\%", "\\\\", "wow!!", "'")) {
            assertThat(ids(search(q(text)))).as(text).isEmpty();
        }
    }

    // Helpers

    private String issue(String name) {
        return issue(name, TODAY);
    }

    private String issue(String name, String startDate) {
        return api.issued(api.retailQuote(name, startDate)).path("id").asString();
    }

    /**
     * Fifteen at each of three instants, so the ID decides the order of many of them. Not issued in the order of time.
     * Returns their IDs, newest first.
     */
    private List<String> issue45(String name) {
        List<JsonNode> issued = new ArrayList<>();
        for (String now : List.of("2026-12-23T10:00:00.000002Z", "2026-12-23T10:00:00.000003Z", "2026-12-23T10:00:00.000001Z")) {
            clock.set(now);
            for (int i = 0; i < 15; i++) {
                issued.add(api.issued(api.retailQuote(name + " " + issued.size(), TODAY)));
            }
        }
        return issued.stream()
                .sorted(Comparator.comparing((JsonNode policy) -> policy.path("movements").path(0).path("recordedAt").asString())
                        .thenComparing(policy -> policy.path("id").asString()).reversed())
                .map(policy -> policy.path("id").asString()).toList();
    }

    private void assertStatuses(String now, List<String> active, List<String> cancelled, List<String> expired) {
        clock.set(now);
        Map<String, List<String>> expected = Map.of("ACTIVE", active, "CANCELLED", cancelled, "EXPIRED", expired);
        expected.forEach((status, policies) -> {
            JsonNode page = search(q("status shop") + "&status=" + status);
            assertThat(ids(page)).as("%s at %s", status, now).containsExactlyInAnyOrderElementsOf(policies);
            assertThat(page.path("totalItems").asInt()).as("%s at %s", status, now).isEqualTo(policies.size());
            assertThat(page.path("items").valueStream()).as("%s at %s", status, now)
                    .allMatch(item -> item.path("status").asString().equals(status));
        });
        JsonNode all = search(q("status shop"));
        assertThat(ids(all)).as(now).hasSize(3);
        all.path("items").forEach(item -> assertThat(item.path("status").asString()).as(now)
                .isEqualTo(api.openPolicy(item.path("id").asString()).path("status").asString()));
    }

    private static String q(String text) {
        return "?q=" + URLEncoder.encode(text, StandardCharsets.UTF_8).replace("+", "%20");
    }

    private HttpResponse<String> get(String query) {
        return api.get("/api/v1/policies" + query);
    }

    private JsonNode search(String query) {
        HttpResponse<String> response = get(query);
        assertThat(response.statusCode()).as(query + "\n" + response.body()).isEqualTo(200);
        return body(response);
    }

    private static List<String> ids(JsonNode page) {
        return page.path("items").valueStream().map(item -> item.path("id").asString()).toList();
    }

    private static void assertPage(JsonNode answer, int page, int size, int totalItems, int totalPages) {
        assertThat(List.of(answer.path("page").asInt(-1), answer.path("size").asInt(-1),
                answer.path("totalItems").asInt(-1), answer.path("totalPages").asInt(-1)))
                .as("page, size, totalItems, totalPages").containsExactly(page, size, totalItems, totalPages);
    }

    private static void assertEmpty(JsonNode answer, int page, int size, int totalItems, int totalPages) {
        assertPage(answer, page, size, totalItems, totalPages);
        assertThat(answer.path("items").isArray()).isTrue();
        assertThat(answer.path("items").size()).isZero();
    }
}
