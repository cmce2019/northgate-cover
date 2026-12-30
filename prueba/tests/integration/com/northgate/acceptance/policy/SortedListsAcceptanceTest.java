package com.northgate.acceptance.policy;

import static com.northgate.acceptance.policy.PolicyClient.JSON;
import static com.northgate.acceptance.policy.PolicyClient.body;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.app.NorthgateApplication;
import java.math.BigDecimal;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.sql.SQLException;
import java.time.LocalDate;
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
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import tools.jackson.databind.JsonNode;

/**
 * Both lists in the order that an agent asks for, on 23 December 2026. Each test replaces all the rows, with SQL: the API
 * cannot give each column an order of its own. The expected order is calculated here, from the values that were written.
 */
class SortedListsAcceptanceTest {
    private static final int RESULTS = 45;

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

    private static <T extends Row> List<T> with(List<T> rows, Predicate<T> filter) {
        return rows.stream().filter(filter).toList();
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
}
