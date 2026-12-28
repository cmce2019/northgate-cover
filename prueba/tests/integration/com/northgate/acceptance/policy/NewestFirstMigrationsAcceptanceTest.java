package com.northgate.acceptance.policy;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.app.Migrations;
import com.northgate.app.NorthgateApplication;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.TreeMap;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import tools.jackson.databind.JsonNode;

/** A database from before S24, when no index had the order of the lists, and one from before S19, with only newest first. */
class NewestFirstMigrationsAcceptanceTest {

    private static final String LAST_BEFORE = "202612250900";
    private static final List<String> NEW = List.of("quoting_add_newest_first_index", "policy_add_newest_first_index");

    private static final String LAST_BEFORE_SORT = "202612250902";
    private static final List<String> NEW_OF_SORT = List.of("quoting_add_sort_indexes", "policy_add_sort_indexes");

    private static final String QUOTE = "019b4a10-0000-7000-8000-000000000001";
    private static final String POLICY = "019b4a10-0000-7000-8000-000000000002";

    /** With SQL and not with the API, whose later versions may need later migrations. */
    private static final String QUOTE_AND_POLICY = """
            insert into quote (id, business_name, business_type, insured_value, annual_premium, loading_threshold,
                minimum_premium, rate_per_thousand, loading_factor, loading_applied, minimum_applied, start_date,
                valid_until, created_by_id, created_by_name, created_at, version, policy_id, policy_number)
            values ('%1$s', 'Old Shop', 'RETAIL_SHOP', 300000, 630, 500000, 150, 2.10, 1.10, false, false, '2026-12-23',
                '2027-01-22', 'agent-a', 'Agent A', '2026-12-23 09:15:30.123456+00', 1, '%2$s', 'NC-000001');
            insert into policy (id, number, quote_id, business_name, business_type, term_start, term_end, created_at, version)
            values ('%2$s', 'NC-000001', '%1$s', 'Old Shop', 'RETAIL_SHOP', '2026-12-23', '2027-12-22',
                '2026-12-23 09:15:30.123456+00', 0);
            insert into policy_version (id, policy_id, number, insured_value, annual_premium, loading_threshold,
                minimum_premium, rate_per_thousand, loading_factor, loading_applied, minimum_applied, effective_from)
            values ('019b4a10-0000-7000-8000-000000000003', '%2$s', 1, 300000, 630, 500000, 150, 2.10, 1.10, false, false,
                '2026-12-23');
            insert into premium_movement (id, policy_id, number, type, effective_date, amount, reason, recorded_by_id,
                recorded_by_name, recorded_at)
            values ('019b4a10-0000-7000-8000-000000000004', '%2$s', 1, 'ISSUE', '2026-12-23', 630, 'Issued', 'agent-a',
                'Agent A', '2026-12-23 09:15:30.123456+00');
            select setval('policy_number_seq', 1)
            """.formatted(QUOTE, POLICY);

    @Test
    void S24_AC3_a_database_from_before_starts_runs_only_the_two_new_migrations_and_keeps_its_data() throws Exception {
        try (var database = new PolicyDatabase()) {
            migrate(database, LAST_BEFORE);
            database.execute(QUOTE_AND_POLICY);
            List<String> historyBefore = history(database, "to_jsonb(h)::text");
            Map<String, String> rows = rowsOfEveryTable(database);
            assertThat(rows).containsKeys("quote", "policy", "policy_version", "premium_movement");

            migrate(database, lastOf(NEW));

            List<String> ran = history(database, "replace(description, ' ', '_')").stream()
                    .skip(historyBefore.size()).toList();
            assertThat(rowsOfEveryTable(database)).isEqualTo(rows);
            // The old rows have the time of each migration: one that runs again adds or changes a row.
            assertThat(history(database, "to_jsonb(h)::text")).startsWith(historyBefore.toArray(String[]::new));
            assertTheApiStartsAndOpensBoth(database);
            assertThat(ran).as("the migrations that ran").containsExactlyInAnyOrderElementsOf(NEW);
        }
    }

    @Test
    void S19_AC5_a_database_from_before_starts_runs_only_the_two_new_migrations_and_keeps_its_data() throws Exception {
        try (var database = new PolicyDatabase()) {
            migrate(database, LAST_BEFORE_SORT);
            database.execute(QUOTE_AND_POLICY);
            List<String> historyBefore = history(database, "to_jsonb(h)::text");
            Map<String, String> rows = rowsOfEveryTable(database);
            assertThat(rows).containsKeys("quote", "policy", "policy_version", "premium_movement");

            migrate(database, lastOf(NEW_OF_SORT));

            List<String> ran = history(database, "replace(description, ' ', '_')").stream()
                    .skip(historyBefore.size()).toList();
            assertThat(rowsOfEveryTable(database)).isEqualTo(rows);
            assertThat(history(database, "to_jsonb(h)::text")).startsWith(historyBefore.toArray(String[]::new));
            assertTheApiStartsAndOpensBoth(database);
            assertThat(ran).as("the migrations that ran").containsExactlyInAnyOrderElementsOf(NEW_OF_SORT);
        }
    }

    private static void assertTheApiStartsAndOpensBoth(PolicyDatabase database) {
        try (var running = new SpringApplicationBuilder(NorthgateApplication.class, PolicyClock.Replacement.class)
                .run(arguments(database, "--server.port=0"))) {
            var api = new PolicyClient(running.getEnvironment().getProperty("local.server.port", Integer.class));

            JsonNode quote = api.openQuote(QUOTE);
            assertThat(quote.path("businessName").asString()).isEqualTo("Old Shop");
            assertThat(quote.path("annualPremium").asString()).isEqualTo("630.00");
            assertThat(quote.path("status").asString()).isEqualTo("ISSUED");
            JsonNode policy = api.openPolicy(POLICY);
            assertThat(policy.path("number").asString()).isEqualTo("NC-000001");
            assertThat(policy.path("quoteId").asString()).isEqualTo(QUOTE);
            assertThat(policy.path("premiumInForce").asString()).isEqualTo("630.00");
            assertThat(policy.path("movements").size()).isEqualTo(1);
        }
    }

    /** The step of compose.yaml that runs the migrations, up to this version. */
    private static void migrate(PolicyDatabase database, String target) {
        Migrations.main(arguments(database, "--spring.flyway.target=" + target));
    }

    /** So the migrations of later stories do not count here. Without the two files, whatever there is. */
    private static String lastOf(List<String> names) throws IOException {
        var files = new PathMatchingResourcePatternResolver();
        String last = "latest";
        for (String name : names) {
            for (var file : files.getResources("classpath*:db/migration/V*__" + name + ".sql")) {
                String version = Objects.requireNonNull(file.getFilename()).substring(1, 13);
                last = last.equals("latest") || version.compareTo(last) > 0 ? version : last;
            }
        }
        return last;
    }

    private static List<String> history(PolicyDatabase database, String column) {
        return database.query("select " + column + " as value from flyway_schema_history h order by installed_rank")
                .stream().map(row -> row.get("value")).toList();
    }

    private static Map<String, String> rowsOfEveryTable(PolicyDatabase database) {
        Map<String, String> rows = new TreeMap<>();
        for (Map<String, String> table : database.query("""
                select tablename from pg_tables where schemaname = 'public' and tablename <> 'flyway_schema_history'
                """)) {
            String name = table.get("tablename");
            rows.put(name, database.query("select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text)::text as rows from \""
                    + name + "\" t").getFirst().get("rows"));
        }
        return rows;
    }

    private static String[] arguments(PolicyDatabase database, String own) {
        return Stream.concat(Stream.of(own), database.properties().entrySet().stream()
                .map(property -> "--" + property.getKey() + "=" + property.getValue())).toArray(String[]::new);
    }
}
