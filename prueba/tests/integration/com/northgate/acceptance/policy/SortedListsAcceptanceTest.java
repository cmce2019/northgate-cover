package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.PolicyClient.JSON;
import static com.northgate.acceptance.policy.PolicyClient.body;
import static com.northgate.acceptance.policy.PolicyClient.fieldsAndCodes;
import static com.northgate.acceptance.policy.PolicyClient.problem;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.app.NorthgateApplication;
import java.math.BigDecimal;
import java.net.URLEncoder;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.function.Predicate;
import java.util.stream.IntStream;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import tools.jackson.databind.JsonNode;

/**
 * Both lists in the order that an agent asks for, on 23 December 2026. Each test replaces all the rows, with SQL: the API
 * cannot give each column an order of its own. The expected order is calculated here, from the values that were written.
 */
class SortedListsAcceptanceTest {

    private static final int RESULTS = 45;
    private static final int SIZE = 20;

    private static final List<String> QUOTE_SORTS =
            List.of("BUSINESS_NAME", "INSURED_VALUE", "ANNUAL_PREMIUM", "START_DATE", "VALID_UNTIL");
    private static final List<String> POLICY_SORTS = List.of("NUMBER", "BUSINESS_NAME", "TERM_START", "TERM_END");

    /** The ones whose dates do not depend on the status come first. */
    private static final List<String> QUOTE_STATUSES =
            List.of("READY", "PENDING_REVIEW", "REJECTED", "ISSUED", "EXPIRED", "START_DATE_PASSED");
    private static final List<String> POLICY_STATUSES = List.of("ACTIVE", "CANCELLED", "EXPIRED");

    private static PolicyDatabase database;
    private static ConfigurableApplicationContext application;
    private static PolicyClient api;

    private record Quote(String id, String name, BigDecimal insuredValue, BigDecimal annualPremium, LocalDate startDate,
            LocalDate validUntil, String status, int minute) implements Row {

        @Override
        public Comparable<?> value(String sort) {
            return switch (sort) {
                case "BUSINESS_NAME" -> name.toLowerCase(Locale.ROOT);
                case "INSURED_VALUE" -> insuredValue;
                case "ANNUAL_PREMIUM" -> annualPremium;
                case "START_DATE" -> startDate;
                case "VALID_UNTIL" -> validUntil;
                default -> throw new IllegalArgumentException(sort);
            };
        }
    }

    private record Policy(String id, String number, String name, LocalDate termStart, LocalDate termEnd, String status,
            int minute) implements Row {

        @Override
        public Comparable<?> value(String sort) {
            return switch (sort) {
                case "NUMBER" -> number;
                case "BUSINESS_NAME" -> name.toLowerCase(Locale.ROOT);
                case "TERM_START" -> termStart;
                case "TERM_END" -> termEnd;
                default -> throw new IllegalArgumentException(sort);
            };
        }
    }

    /** A row of a list, created some minutes after 10:00. */
    private interface Row {

        String id();

        String status();

        int minute();

        Comparable<?> value(String sort);
    }

    @BeforeAll
    static void start() {
        database = new PolicyDatabase();
        application = new SpringApplicationBuilder(NorthgateApplication.class, PolicyClock.Replacement.class)
                .run(Stream.concat(Stream.of("--server.port=0"), database.properties().entrySet().stream()
                        .map(property -> "--" + property.getKey() + "=" + property.getValue())).toArray(String[]::new));
        api = new PolicyClient(application.getEnvironment().getProperty("local.server.port", Integer.class));
    }

    @AfterAll
    static void stop() {
        if (application != null) {
            application.close();
        }
        if (database != null) {
            database.close();
        }
    }

    // S19_AC1

    static Stream<Arguments> quoteOrders() {
        return orders(QUOTE_SORTS);
    }

    static Stream<Arguments> policyOrders() {
        return orders(POLICY_SORTS);
    }

    @ParameterizedTest
    @MethodSource("quoteOrders")
    void S19_AC1_the_pages_of_quotes_have_each_one_once_in_the_order_also_with_a_status(String sort, String direction)
            throws SQLException {
        List<Quote> few = IntStream.range(0, RESULTS).mapToObj(i -> quote(QUOTE_STATUSES.get(i % 4), i)).toList();
        writeQuotes(few);
        assertPages("quotes", "", sort, direction, few);

        List<Quote> all = QUOTE_STATUSES.stream()
                .flatMap(status -> IntStream.range(0, RESULTS).mapToObj(i -> quote(status, i))).toList();
        writeQuotes(all);
        for (String status : QUOTE_STATUSES) {
            assertPages("quotes", "&status=" + status, sort, direction, with(all, quote -> quote.status().equals(status)));
        }
    }

    @ParameterizedTest
    @MethodSource("policyOrders")
    void S19_AC1_the_pages_of_policies_have_each_one_once_in_the_order_also_with_a_text_and_a_status(
            String sort, String direction) throws SQLException {
        List<Policy> few = IntStream.range(0, RESULTS).mapToObj(i -> policy(POLICY_STATUSES.get(i % 2), "Shop", 1, i)).toList();
        writePolicies(few);
        assertPages("policies", "", sort, direction, few);

        // For each status 45 shops, with numbers from NC-000100, NC-000200 and NC-000300, and 45 others, with the ones after them.
        List<Policy> all = new ArrayList<>();
        for (int s = 0; s < POLICY_STATUSES.size(); s++) {
            for (int i = 0; i < RESULTS; i++) {
                all.add(policy(POLICY_STATUSES.get(s), "Shop", s + 1, i));
                all.add(policy(POLICY_STATUSES.get(s), "Office", s + 4, i));
            }
        }
        writePolicies(all);
        for (String status : POLICY_STATUSES) {
            List<Policy> shops = with(all, policy -> policy.status().equals(status) && isShop(policy));
            assertPages("policies", "&q=sHOP&status=" + status, sort, direction, shops);
        }
        assertPages("policies", "&q=nc-0002", sort, direction, with(all, policy -> policy.number().startsWith("NC-0002")));
        // More than 45, so that each filter is also there without the other.
        assertPages("policies", "&status=EXPIRED", sort, direction, with(all, policy -> policy.status().equals("EXPIRED")));
        assertPages("policies", "&q=shop", sort, direction, with(all, SortedListsAcceptanceTest::isShop));
    }

    @Test
    void S19_AC1_amounts_sort_as_numbers_and_names_ignore_case() throws SQLException {
        LocalDate day = LocalDate.parse("2027-01-05");
        List<String> names = List.of("gamma", "Beta", "zoo", "alpha", "Ángel", "Zebra");
        List<String> amounts = List.of("10000.00", "9000.00", "100000.00", "9999.99", "2000000.00", "10000.01");
        writeQuotes(IntStream.range(0, 6).mapToObj(i -> new Quote(id("name", i), names.get(i), new BigDecimal(amounts.get(i)),
                new BigDecimal(amounts.get(5 - i)), day, day, "READY", i)).toList());
        writePolicies(IntStream.range(0, 6).mapToObj(i -> new Policy(id("name", i), "NC-00000" + (i + 1), names.get(i), day, day,
                "ACTIVE", i)).toList());

        // By the bytes of the small letters, so the accent comes last, as the story says.
        List<String> byName = List.of("alpha", "Beta", "gamma", "Zebra", "zoo", "Ángel");
        List<String> byAmount = List.of("9000.00", "9999.99", "10000.00", "10000.01", "100000.00", "2000000.00");
        assertThat(values("quotes", "BUSINESS_NAME", "ASC", "businessName")).containsExactlyElementsOf(byName);
        assertThat(values("quotes", "BUSINESS_NAME", "DESC", "businessName")).containsExactlyElementsOf(byName.reversed());
        assertThat(values("policies", "BUSINESS_NAME", "ASC", "businessName")).containsExactlyElementsOf(byName);
        assertThat(values("policies", "BUSINESS_NAME", "DESC", "businessName")).containsExactlyElementsOf(byName.reversed());
        assertThat(values("quotes", "INSURED_VALUE", "ASC", "insuredValue")).containsExactlyElementsOf(byAmount);
        assertThat(values("quotes", "INSURED_VALUE", "DESC", "insuredValue")).containsExactlyElementsOf(byAmount.reversed());
        assertThat(values("quotes", "ANNUAL_PREMIUM", "ASC", "annualPremium")).containsExactlyElementsOf(byAmount);
        assertThat(values("quotes", "ANNUAL_PREMIUM", "DESC", "annualPremium")).containsExactlyElementsOf(byAmount.reversed());
    }

    // S19_AC2

    @ParameterizedTest
    @CsvSource({"quotes, READY", "policies, ACTIVE"})
    void S19_AC2_without_sort_the_order_is_newest_first_and_direction_alone_changes_nothing(String list, String status)
            throws SQLException {
        List<Row> rows = new ArrayList<>();
        if (list.equals("quotes")) {
            List<Quote> quotes = IntStream.range(0, RESULTS).mapToObj(i -> quote(QUOTE_STATUSES.get(i % 2), i)).toList();
            writeQuotes(quotes);
            rows.addAll(quotes);
        } else {
            List<Policy> policies = IntStream.range(0, RESULTS).mapToObj(i -> policy(POLICY_STATUSES.get(i % 2), "Shop", 1, i)).toList();
            writePolicies(policies);
            rows.addAll(policies);
        }
        List<String> newestFirst = ids(rows.stream().sorted(Comparator.comparingInt(Row::minute).thenComparing(Row::id).reversed()));

        // With a sort the direction does change the order, so the API reads both.
        List<String> byName = sorted(rows, "BUSINESS_NAME", "ASC");
        assertThat(ids(page(list, "?size=100&sort=BUSINESS_NAME&direction=ASC"))).containsExactlyElementsOf(byName);
        assertThat(ids(page(list, "?size=100&sort=BUSINESS_NAME&direction=DESC"))).containsExactlyElementsOf(byName.reversed());
        assertThat(newestFirst).isNotEqualTo(byName).isNotEqualTo(byName.reversed());

        List<String> withStatus = newestFirst.stream()
                .filter(id -> rows.stream().anyMatch(row -> row.id().equals(id) && row.status().equals(status))).toList();
        for (String direction : List.of("", "&direction=ASC", "&direction=DESC")) {
            assertThat(ids(page(list, "?size=100" + direction))).as(direction).containsExactlyElementsOf(newestFirst);
            assertThat(ids(page(list, "?size=20&page=1" + direction))).as(direction)
                    .containsExactlyElementsOf(newestFirst.subList(20, 40));
            assertThat(ids(page(list, "?size=100&status=" + status + direction))).as(direction)
                    .containsExactlyElementsOf(withStatus);
        }
    }

    /** Each list also refuses the values that only the other one has. */
    @ParameterizedTest
    @CsvSource({
        "quotes,   STATUS", "quotes,   CREATED_BY", "quotes,   id;drop table policy", "quotes,   NUMBER", "quotes,   TERM_END",
        "quotes,   business_name", "quotes,   businessName", "quotes,   0", "quotes,   'INSURED_VALUE,START_DATE'",
        "policies, STATUS", "policies, CREATED_BY", "policies, id;drop table policy", "policies, INSURED_VALUE",
        "policies, VALID_UNTIL", "policies, number", "policies, termStart", "policies, 0", "policies, 'NUMBER,TERM_END'"
    })
    void S19_AC2_another_sort_is_an_invalid_value(String list, String sort) {
        for (String others : List.of("", "&direction=DESC", "&page=1&size=20")) {
            assertInvalid(list, "?sort=" + encoded(sort) + others, "sort INVALID_VALUE");
        }
        assertThat(page(list, "?sort=BUSINESS_NAME").path("items").isArray()).isTrue();
    }

    @ParameterizedTest
    @CsvSource({"quotes, UP", "quotes, asc", "quotes, ASCENDING", "quotes, 1", "policies, UP", "policies, desc", "policies, ASC;", "policies, 0"})
    void S19_AC2_another_direction_is_an_invalid_value_also_without_sort(String list, String direction) {
        assertInvalid(list, "?direction=" + encoded(direction), "direction INVALID_VALUE");
        assertInvalid(list, "?sort=BUSINESS_NAME&direction=" + encoded(direction), "direction INVALID_VALUE");
        assertThat(page(list, "?sort=BUSINESS_NAME&direction=DESC").path("items").isArray()).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"quotes", "policies"})
    void S19_AC2_all_wrong_parameters_come_in_one_answer(String list) {
        assertInvalid(list, "?sort=STATUS&direction=UP&status=OTHER&page=-1&size=101", "sort INVALID_VALUE", "direction INVALID_VALUE",
                "status INVALID_VALUE", "page OUT_OF_RANGE", "size OUT_OF_RANGE");
    }

    // Rows

    /**
     * Quote {@code i} of 45 with this status. Each column has three values, for 10, 25 and 10 of the 45, so the 25 are in two
     * pages in both directions. Each column divides them in its own way.
     */
    private static Quote quote(String status, int i) {
        LocalDate start = LocalDate.parse(status.equals("START_DATE_PASSED") ? "2026-12-20" : "2027-01-05");
        LocalDate until = LocalDate.parse(status.equals("EXPIRED") ? "2026-12-20" : "2026-12-30");
        return new Quote(id("quote " + status, i), name("Shop", i),
                amount(List.of("90000.00", "100000.00", "1500000.00"), i * 2), amount(List.of("9000.00", "9999.99", "10000.00"), i * 4),
                start.plusDays(group(i * 7)), until.plusDays(group(i * 8)), status, minute(i));
    }

    /** As {@link #quote}. The end of a real term follows from its start: here it does not, so that each has its own order. */
    private static Policy policy(String status, String kind, int hundred, int i) {
        LocalDate end = LocalDate.parse(status.equals("EXPIRED") ? "2026-12-20" : "2027-06-30");
        return new Policy(id("policy " + status + kind, i), "NC-000%d%02d".formatted(hundred, i * 19 % RESULTS), name(kind, i),
                LocalDate.parse("2026-01-30").plusDays(group(i * 7)), end.plusDays(group(i * 8)), status, minute(i));
    }

    /** 0 for 10 of the 45, 1 for 25 and 2 for 10. */
    private static int group(int i) {
        int place = i % RESULTS;
        if (place < 10) {
            return 0;
        }
        return place < 35 ? 1 : 2;
    }

    /** Equal names with other letters in capitals, which would be three groups in the order of the bytes. */
    private static String name(String kind, int i) {
        String name = List.of("Alpha ", "Beta ", "Gamma ").get(group(i * 11)) + kind;
        return switch (i % 3) {
            case 0 -> name.toLowerCase(Locale.ROOT);
            case 1 -> name.toUpperCase(Locale.ROOT);
            default -> name;
        };
    }

    private static BigDecimal amount(List<String> amounts, int i) {
        return new BigDecimal(amounts.get(group(i)));
    }

    /** Five instants, with nine rows each. */
    private static int minute(int i) {
        return i * 13 % RESULTS / 9;
    }

    /** Always the same, and in no order. */
    private static String id(String kind, int i) {
        return UUID.nameUUIDFromBytes((kind + " " + i).getBytes(StandardCharsets.UTF_8)).toString();
    }

    private static void writeQuotes(List<Quote> quotes) throws SQLException {
        database.execute("delete from quote");
        database.execute("""
                insert into quote (id, business_name, business_type, insured_value, annual_premium, loading_threshold,
                    minimum_premium, rate_per_thousand, loading_factor, loading_applied, minimum_applied, start_date,
                    valid_until, created_by_id, created_by_name, created_at, version, policy_id, policy_number,
                    review_status, review_comment, reviewed_by_id, reviewed_by_name, reviewed_at)
                select id, name, 'RETAIL_SHOP', insured, premium, 500000, 150, 2.10, 1.10, false, false, start, until, 'agent-a',
                    'Agent A', timestamptz '2026-12-22 10:00:00+00' + minute * interval '1 minute', 0,
                    case when status = 'ISSUED' then id end, case when status = 'ISSUED' then 'NC-000001' end,
                    case status when 'REJECTED' then 'REJECTED' when 'PENDING_REVIEW' then 'PENDING' else 'NOT_REQUIRED' end,
                    case when status = 'REJECTED' then 'Reviewed' end, case when status = 'REJECTED' then 'agent-b' end,
                    case when status = 'REJECTED' then 'Agent B' end, case when status = 'REJECTED' then now() end
                from jsonb_to_recordset(?::jsonb) as t (id uuid, name text, insured numeric, premium numeric, start date, until date,
                    status text, minute int)
                """, JSON.writeValueAsString(quotes.stream().map(quote -> Map.of("id", quote.id(), "name", quote.name(), "insured",
                        quote.insuredValue().toPlainString(), "premium", quote.annualPremium().toPlainString(), "start",
                        quote.startDate().toString(), "until", quote.validUntil().toString(), "status", quote.status(), "minute",
                        quote.minute())).toList()));
    }

    /** Without versions and movements, which the list does not read and nobody can delete. */
    private static void writePolicies(List<Policy> policies) throws SQLException {
        database.execute("delete from policy");
        database.execute("""
                insert into policy (id, number, quote_id, business_name, business_type, term_start, term_end, cancelled_from,
                    created_at, version)
                select id, number, id, name, 'RETAIL_SHOP', term_start, term_end, case when status = 'CANCELLED' then term_start end,
                    timestamptz '2026-12-22 10:00:00+00' + minute * interval '1 minute', 0
                from jsonb_to_recordset(?::jsonb) as t (id uuid, number text, name text, term_start date, term_end date, status text,
                    minute int)
                """, JSON.writeValueAsString(policies.stream().map(policy -> Map.of("id", policy.id(), "number", policy.number(),
                        "name", policy.name(), "term_start", policy.termStart().toString(), "term_end", policy.termEnd().toString(),
                        "status", policy.status(), "minute", policy.minute())).toList()));
    }

    // Helpers

    private static Stream<Arguments> orders(List<String> sorts) {
        return sorts.stream().flatMap(sort -> Stream.of(Arguments.of(sort, "ASC"), Arguments.of(sort, "DESC")));
    }

    private static <T extends Row> List<T> with(List<T> rows, Predicate<T> filter) {
        return rows.stream().filter(filter).toList();
    }

    private static boolean isShop(Policy policy) {
        return policy.name().toLowerCase(Locale.ROOT).contains("shop");
    }

    /** The IDs in this order: first the value, then the ID in the same direction. */
    @SuppressWarnings("unchecked")
    private static List<String> sorted(List<? extends Row> rows, String sort, String direction) {
        Comparator<Row> byValue = (one, other) -> ((Comparable<Object>) one.value(sort)).compareTo(other.value(sort));
        List<String> ascending = ids(rows.stream().map(Row.class::cast).sorted(byValue.thenComparing(Row::id)));
        return direction.equals("ASC") ? ascending : ascending.reversed();
    }

    /** Every page, and the ones after the last. */
    private static void assertPages(String list, String filter, String sort, String direction, List<? extends Row> rows) {
        List<String> expected = sorted(rows, sort, direction);
        int total = expected.size();
        int pages = (total + SIZE - 1) / SIZE;
        assertThat(total).as("rows with %s", filter).isGreaterThanOrEqualTo(RESULTS);
        if (!sort.equals("NUMBER") && total == RESULTS) {
            Map<String, Comparable<?>> values = new HashMap<>();
            rows.forEach(row -> values.put(row.id(), row.value(sort)));
            assertThat(values.get(expected.get(SIZE - 1))).as("the same value at the end of a page and the start of the next one")
                    .isEqualTo(values.get(expected.get(SIZE)));
        }

        String query = "?size=" + SIZE + filter + "&sort=" + sort;
        // Ascending is what a request without a direction gets.
        for (String order : direction.equals("ASC") ? List.of("&direction=ASC", "") : List.of("&direction=DESC")) {
            List<String> listed = new ArrayList<>();
            for (int number = 0; number < pages; number++) {
                JsonNode page = page(list, query + order + "&page=" + number);
                assertPage(page, number, total, pages);
                assertThat(ids(page)).as("page %s of %s%s", number, query, order)
                        .containsExactlyElementsOf(expected.subList(number * SIZE, Math.min(total, (number + 1) * SIZE)));
                listed.addAll(ids(page));
            }
            assertThat(listed).containsExactlyElementsOf(expected);
        }
        for (int number : List.of(pages, Integer.MAX_VALUE)) {
            JsonNode after = page(list, query + "&direction=" + direction + "&page=" + number);
            assertPage(after, number, total, pages);
            assertThat(after.path("items").isArray()).isTrue();
            assertThat(after.path("items").size()).isZero();
        }
    }

    private static void assertPage(JsonNode page, int number, int total, int pages) {
        assertThat(List.of(page.path("page").asInt(-1), page.path("size").asInt(-1), page.path("totalItems").asInt(-1),
                page.path("totalPages").asInt(-1))).as("page, size, totalItems, totalPages").containsExactly(number, SIZE, total, pages);
    }

    private static void assertInvalid(String list, String query, String... errors) {
        assertThat(fieldsAndCodes(problem(api.get("/api/v1/" + list + query), 400, "VALIDATION_FAILED"))).as(query)
                .containsExactlyInAnyOrder(errors);
    }

    private static List<String> values(String list, String sort, String direction, String field) {
        return page(list, "?sort=" + sort + "&direction=" + direction).path("items").valueStream()
                .map(item -> item.path(field).asString()).toList();
    }

    private static JsonNode page(String list, String query) {
        HttpResponse<String> response = api.get("/api/v1/" + list + query);
        assertThat(response.statusCode()).as(query + "\n" + response.body()).isEqualTo(200);
        return body(response);
    }

    private static List<String> ids(JsonNode page) {
        return page.path("items").valueStream().map(item -> item.path("id").asString()).toList();
    }

    private static List<String> ids(Stream<Row> rows) {
        return rows.map(Row::id).toList();
    }

    private static String encoded(String value) {
        return URLEncoder.encode(value, StandardCharsets.UTF_8);
    }
}
