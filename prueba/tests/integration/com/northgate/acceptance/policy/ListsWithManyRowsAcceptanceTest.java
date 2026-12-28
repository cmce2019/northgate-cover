package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.PolicyClient.JSON;
import static com.northgate.acceptance.policy.PolicyClient.body;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.app.NorthgateApplication;
import java.net.http.HttpResponse;
import java.sql.SQLException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import tools.jackson.databind.JsonNode;

/**
 * Both lists with 20,000 rows, on 23 December 2026. PostgreSQL writes the plan of every statement to its log, so the
 * tests see the SQL that the API really sends. Nothing measures time: it depends on the machine.
 */
class ListsWithManyRowsAcceptanceTest {

    private static final int ROWS = 20_000;
    private static final int SIZE = 20;

    /** The driver and PostgreSQL can change to a plan for any value after five uses each. */
    private static final int REQUESTS = 12;

    /** The first line of a plan. Its JSON comes in the next lines, which begin with a tab. */
    private static final Pattern PLAN = Pattern.compile("plan:\\R((?:\\t.*(?:\\R|$))+)");

    private static PolicyDatabase database;
    private static ConfigurableApplicationContext application;
    private static PolicyClient api;

    /** One row of a list. {@code createdAt} is in microseconds, as PostgreSQL stores it. */
    private record Row(long createdAt, String id, JsonNode item) {}

    @BeforeAll
    static void startWithManyRows() throws SQLException {
        database = new PolicyDatabase();
        // Before the API starts, because it is for new connections.
        database.execute("""
                load 'auto_explain';
                do $$
                begin
                    execute format('alter database %I set session_preload_libraries = auto_explain', current_database());
                    execute format('alter database %I set auto_explain.log_min_duration = 0', current_database());
                    execute format('alter database %I set auto_explain.log_format = json', current_database());
                end
                $$
                """);
        application = new SpringApplicationBuilder(NorthgateApplication.class, PolicyClock.Replacement.class)
                .run(Stream.concat(Stream.of("--server.port=0"), database.properties().entrySet().stream()
                        .map(property -> "--" + property.getKey() + "=" + property.getValue())).toArray(String[]::new));
        api = new PolicyClient(application.getEnvironment().getProperty("local.server.port", Integer.class));
        createRows();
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

    @ParameterizedTest
    @CsvSource({"policies, policy", "quotes, quote"})
    void S24_AC1_the_first_page_is_read_from_an_index_in_its_order(String list, String table) throws Exception {
        String begin = mark();
        for (int i = 0; i < REQUESTS; i++) {
            JsonNode page = page(list, "");
            assertThat(page.path("items").size()).isEqualTo(SIZE);
            assertThat(page.path("totalItems").asInt()).isEqualTo(ROWS);
        }
        String end = mark();

        // The statement that counts may read the whole table.
        List<JsonNode> plans = plansBetween(begin, end).stream()
                .filter(plan -> !plan.path("Query Text").asString().toLowerCase(Locale.ROOT).contains("count("))
                .filter(plan -> nodes(plan.path("Plan")).stream().anyMatch(node -> reads(node, table)))
                .toList();
        assertThat(plans).as("statements that read a page of " + table).hasSizeGreaterThanOrEqualTo(REQUESTS);
        assertThat(plans.stream().map(ListsWithManyRowsAcceptanceTest::steps).distinct()).as("plans of the page")
                .allSatisfy(steps -> {
                    assertThat(steps).noneMatch(step -> step.contains("Sort"));
                    assertThat(steps.stream().filter(step -> step.endsWith(" " + table)))
                            .isSubsetOf("Index Scan of " + table, "Index Only Scan of " + table);
                });
    }

    @ParameterizedTest
    @CsvSource({
        "policies, policy, NUMBER,         ASC", "policies, policy, NUMBER,         DESC",
        "policies, policy, BUSINESS_NAME,  ASC", "policies, policy, BUSINESS_NAME,  DESC",
        "policies, policy, TERM_START,     ASC", "policies, policy, TERM_START,     DESC",
        "policies, policy, TERM_END,       ASC", "policies, policy, TERM_END,       DESC",
        "quotes,   quote,  BUSINESS_NAME,  ASC", "quotes,   quote,  BUSINESS_NAME,  DESC",
        "quotes,   quote,  INSURED_VALUE,  ASC", "quotes,   quote,  INSURED_VALUE,  DESC",
        "quotes,   quote,  ANNUAL_PREMIUM, ASC", "quotes,   quote,  ANNUAL_PREMIUM, DESC",
        "quotes,   quote,  START_DATE,     ASC", "quotes,   quote,  START_DATE,     DESC",
        "quotes,   quote,  VALID_UNTIL,    ASC", "quotes,   quote,  VALID_UNTIL,    DESC"
    })
    void S19_AC5_the_first_page_of_each_order_is_read_from_an_index_in_that_order(
            String list, String table, String sort, String direction) throws Exception {
        String begin = mark();
        for (int i = 0; i < REQUESTS; i++) {
            JsonNode page = page(list, "?sort=" + sort + "&direction=" + direction);
            assertThat(page.path("items").size()).isEqualTo(SIZE);
            assertThat(page.path("totalItems").asInt()).isEqualTo(ROWS);
        }
        String end = mark();

        List<JsonNode> plans = plansBetween(begin, end).stream()
                .filter(plan -> !plan.path("Query Text").asString().toLowerCase(Locale.ROOT).contains("count("))
                .filter(plan -> nodes(plan.path("Plan")).stream().anyMatch(node -> reads(node, table)))
                .toList();
        assertThat(plans).as("statements that read a page of " + table).hasSizeGreaterThanOrEqualTo(REQUESTS);
        // Newest first comes from an index too, so the statement has to ask for this order.
        assertThat(plans).allSatisfy(plan -> assertThat(plan.path("Query Text").asString().toLowerCase(Locale.ROOT)
                .replaceFirst("(?s).*order by", "")).as("the order of the statement").contains(sort.toLowerCase(Locale.ROOT)));
        assertThat(plans.stream().map(ListsWithManyRowsAcceptanceTest::steps).distinct()).as("plans of the page")
                .allSatisfy(steps -> {
                    // Also no `Incremental Sort`.
                    assertThat(steps).noneMatch(step -> step.contains("Sort"));
                    assertThat(steps.stream().filter(step -> step.endsWith(" " + table)))
                            .isSubsetOf("Index Scan of " + table, "Index Only Scan of " + table);
                });
    }

    @ParameterizedTest
    @CsvSource({
        ",          ",
        ",          ACTIVE",
        ",          CANCELLED",
        ",          EXPIRED",
        "hARBOUR s, ",
        "nc-01,     ",
        "hARBOUR s, ACTIVE",
        "hARBOUR s, CANCELLED",
        "hARBOUR s, EXPIRED",
        "nc-01,     ACTIVE"
    })
    void S24_AC2_the_pages_of_policies_have_the_same_items_order_and_totals(String text, String status) {
        List<Row> all = rows("""
                select (extract(epoch from created_at) * 1000000)::bigint as created_at, id, jsonb_build_object(
                    'id', id, 'number', number, 'businessName', business_name, 'businessType', business_type,
                    'termStart', term_start, 'termEnd', term_end, 'status',
                    case when cancelled_from is not null then 'CANCELLED'
                        when term_end < date '2026-12-23' then 'EXPIRED' else 'ACTIVE' end) as item
                from policy
                """);
        List<Row> expected = all.stream()
                .filter(row -> text == null || contains(row, "businessName", text) || contains(row, "number", text))
                .filter(row -> status == null || row.item().path("status").asString().equals(status))
                .toList();

        assertPages("policies", (text == null ? "" : "&q=" + text.replace(" ", "%20")) + status(status), expected);
    }

    @ParameterizedTest
    @CsvSource({"''", "READY", "PENDING_REVIEW", "REJECTED", "EXPIRED", "START_DATE_PASSED", "ISSUED"})
    void S24_AC2_the_pages_of_quotes_have_the_same_items_order_and_totals(String status) {
        List<Row> all = rows("""
                select (extract(epoch from created_at) * 1000000)::bigint as created_at, id, jsonb_build_object(
                    'id', id, 'businessName', business_name, 'businessType', business_type,
                    'insuredValue', insured_value::text, 'annualPremium', annual_premium::text,
                    'startDate', start_date, 'validUntil', valid_until,
                    'createdBy', jsonb_build_object('id', created_by_id, 'name', created_by_name), 'status',
                    case when policy_id is not null then 'ISSUED' when review_status = 'REJECTED' then 'REJECTED'
                        when valid_until < date '2026-12-23' then 'EXPIRED'
                        when start_date < date '2026-12-23' then 'START_DATE_PASSED'
                        when review_status = 'PENDING' then 'PENDING_REVIEW' else 'READY' end) as item
                from quote
                """);
        List<Row> expected = all.stream()
                .filter(row -> status.isEmpty() || row.item().path("status").asString().equals(status))
                .toList();

        assertPages("quotes", status(status.isEmpty() ? null : status), expected);
    }

    // Helpers

    /**
     * Thirty rows at each instant, so the ID decides much of the order. Neither the IDs nor the instants are in the
     * order in which the rows are stored. The policies are not from these quotes, so that the quotes can have every
     * status: the lists do not read both tables. The start dates of the quotes go from three days before today to three
     * days after it, with every last valid day.
     */
    private static void createRows() throws SQLException {
        String source = """
                 from (select n, md5(kind || n)::uuid as id,
                        (array['Harbour', 'Juniper', 'Copper', 'Orchard'])[1 + n % 4] || ' Shop ' || n as name,
                        date '2025-06-01' + n % 611 as start,
                        timestamptz '2026-12-22 10:00:00+00' - n * 7919 % 20000 / 30 * interval '1 minute' as at
                    from generate_series(1, 20000) n, (values (?::text)) k (kind)) s
                """;
        database.execute("""
                insert into policy (id, number, quote_id, business_name, business_type, term_start, term_end,
                    cancelled_from, created_at, version)
                select id, 'NC-' || lpad(n::text, 6, '0'), md5('quote of ' || n)::uuid, name, 'RETAIL_SHOP', start,
                    (start + interval '1 year')::date - 1, case when n % 7 = 0 then start + 30 end, at, 0
                """ + source, "policy");
        database.execute("""
                insert into quote (id, business_name, business_type, insured_value, annual_premium, loading_threshold,
                    minimum_premium, rate_per_thousand, loading_factor, loading_applied, minimum_applied, start_date,
                    valid_until, created_by_id, created_by_name, created_at, version, policy_id, policy_number,
                    review_status, review_comment, reviewed_by_id, reviewed_by_name, reviewed_at)
                select id, name, 'RETAIL_SHOP', 300000, 630, 500000, 150, 2.10, 1.10, false, false, date '2026-12-23' + n % 7 - 3,
                    date '2026-12-23' + n % 61 - 30, 'agent-a', 'Agent A', at, 0,
                    case when n % 5 = 0 then md5('policy of ' || n)::uuid end,
                    case when n % 5 = 0 then 'NC-' || lpad(n::text, 6, '0') end,
                    (array['NOT_REQUIRED', 'REJECTED', 'PENDING', 'NOT_REQUIRED', 'APPROVED'])[1 + n % 5],
                    case when n % 5 in (1, 4) then 'Reviewed' end, case when n % 5 in (1, 4) then 'agent-b' end,
                    case when n % 5 in (1, 4) then 'Agent B' end, case when n % 5 in (1, 4) then at end
                """ + source, "quote");
        database.execute("analyze policy, quote");
    }

    /** All the rows in the order of the list, calculated here and not by PostgreSQL. */
    private static List<Row> rows(String sql) {
        List<Row> rows = database.query(sql).stream()
                .map(row -> new Row(Long.parseLong(row.get("created_at")), row.get("id"), JSON.readTree(row.get("item"))))
                .sorted(Comparator.comparingLong(Row::createdAt).thenComparing(Row::id).reversed())
                .toList();
        assertThat(rows).hasSize(ROWS);
        return rows;
    }

    private static void assertPages(String list, String filter, List<Row> expected) {
        int total = expected.size();
        int pages = (total + SIZE - 1) / SIZE;
        assertThat(pages).as("a first, a middle and a last page").isGreaterThanOrEqualTo(3);
        assertThat(expected.stream().map(Row::createdAt).distinct().count()).as("rows with the same created_at")
                .isLessThan(total);

        for (int page : List.of(0, pages / 2, pages - 1)) {
            JsonNode answer = page(list, "?size=" + SIZE + "&page=" + page + filter);
            assertThat(answer.path("items").valueStream().toList()).as("page %s of %s", page, pages)
                    .containsExactlyElementsOf(expected.subList(page * SIZE, Math.min(total, (page + 1) * SIZE)).stream()
                            .map(Row::item).toList());
            assertThat(List.of(answer.path("page").asInt(-1), answer.path("size").asInt(-1),
                    answer.path("totalItems").asInt(-1), answer.path("totalPages").asInt(-1)))
                    .as("page, size, totalItems, totalPages").containsExactly(page, SIZE, total, pages);
        }
    }

    private static String status(String status) {
        return status == null ? "" : "&status=" + status;
    }

    private static boolean contains(Row row, String field, String text) {
        return row.item().path(field).asString().toLowerCase(Locale.ROOT).contains(text.toLowerCase(Locale.ROOT));
    }

    private static JsonNode page(String list, String query) {
        HttpResponse<String> response = api.get("/api/v1/" + list + query);
        assertThat(response.statusCode()).as(response.body()).isEqualTo(200);
        return body(response);
    }

    /** Writes a statement to the log that nobody else sends, and waits until the log has it. */
    private static String mark() throws InterruptedException {
        String mark = UUID.randomUUID().toString();
        database.query("select '" + mark + "' as mark");
        long limit = System.nanoTime() + Duration.ofSeconds(10).toNanos();
        while (!database.log().contains(mark) && System.nanoTime() < limit) {
            Thread.sleep(50);
        }
        assertThat(database.log().contains(mark)).as("the log of PostgreSQL has the plans").isTrue();
        return mark;
    }

    private static List<JsonNode> plansBetween(String begin, String end) {
        String log = database.log();
        Matcher plan = PLAN.matcher(log.substring(log.indexOf(begin), log.indexOf(end)));
        List<JsonNode> plans = new ArrayList<>();
        while (plan.find()) {
            // The plan of the end mark is cut in the middle.
            if (plan.end() < plan.regionEnd()) {
                plans.add(JSON.readTree(plan.group(1)));
            }
        }
        return plans;
    }

    /** The step and all the steps below it. */
    private static List<JsonNode> nodes(JsonNode plan) {
        List<JsonNode> nodes = new ArrayList<>(List.of(plan));
        plan.path("Plans").forEach(child -> nodes.addAll(nodes(child)));
        return nodes;
    }

    /** For example {@code Limit, Sort, Seq Scan of quote}. */
    private static List<String> steps(JsonNode plan) {
        return nodes(plan.path("Plan")).stream().map(node -> node.path("Node Type").asString()
                + (node.has("Relation Name") ? " of " + node.path("Relation Name").asString() : "")).toList();
    }

    private static boolean reads(JsonNode node, String table) {
        return node.path("Relation Name").asString("").equals(table);
    }
}
