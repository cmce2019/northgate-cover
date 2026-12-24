package com.northgate.acceptance.policy;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.app.NorthgateApplication;
import java.sql.SQLException;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import tools.jackson.databind.JsonNode;

/** A database from before S20, when the migrations were in a folder for each module. */
class MovedMigrationsAcceptanceTest {

    /**
     * The checksums that Flyway stored before the move. A different one stops the application of everybody who has a
     * database, so never correct a number here: the file must get its old content back.
     */
    private static final List<Migration> OLD = List.of(
            new Migration("quoting/", "202612232100", "create quote", "1903802883"),
            new Migration("quoting/", "202612240900", "add policy to quote", "-268715977"),
            new Migration("policy/", "202612240901", "create policy", "-345137569"),
            new Migration("policy/", "202612240902", "add reversed to policy version", "839033674"),
            new Migration("quoting/", "202612241100", "add review to quote", "-1147865379"),
            new Migration("policy/", "202612241606", "add policy search index", "773169720"),
            new Migration("", "202612250900", "grant application permissions", "-1865922491"));

    private record Migration(String folder, String version, String description, String checksum) {

        String stored() {
            return String.join("|", version, description, checksum, "SQL", "t");
        }

        String script() {
            return folder + "V" + version + "__" + description.replace(' ', '_') + ".sql";
        }
    }

    @Test
    void S20_AC2_a_database_from_before_the_move_starts_and_stays_the_same() throws SQLException {
        try (var database = new PolicyDatabase()) {
            String quoteId;
            JsonNode quote;
            JsonNode policy;
            try (var before = start(database)) {
                PolicyClient api = client(before);
                quoteId = api.retailQuote("Moved Shop", "2026-12-23");
                policy = api.issued(quoteId);
                quote = api.openQuote(quoteId);
            }
            assertThat(history(database)).containsAll(OLD.stream().map(Migration::stored).toList());
            for (Migration migration : OLD) {
                database.execute("update flyway_schema_history set script = ? where version = ?",
                        migration.script(), migration.version());
            }
            Map<String, String> rows = rowsOfEveryTable(database);
            assertThat(rows).containsKeys("flyway_schema_history", "quote", "policy", "policy_version", "premium_movement");
            assertThat(rows.get("flyway_schema_history")).contains("policy/V202612240901__create_policy.sql");

            try (var after = start(database)) {
                assertThat(rowsOfEveryTable(database)).isEqualTo(rows);
                PolicyClient api = client(after);
                assertThat(api.openQuote(quoteId)).isEqualTo(quote);
                assertThat(api.openPolicy(policy.path("id").asString())).isEqualTo(policy);
            }
        }
    }

    private static List<String> history(PolicyDatabase database) {
        return database.query("""
                select concat_ws('|', version, description, checksum, type, case when success then 't' else 'f' end) as row
                from flyway_schema_history order by installed_rank
                """).stream().map(row -> row.get("row")).toList();
    }

    /** Also the history of Flyway, with the time of each migration: one that runs again adds or changes a row. */
    private static Map<String, String> rowsOfEveryTable(PolicyDatabase database) {
        Map<String, String> rows = new TreeMap<>();
        for (Map<String, String> table : database.query("select tablename from pg_tables where schemaname = 'public'")) {
            String name = table.get("tablename");
            rows.put(name, database.query("select jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text)::text as rows from \""
                    + name + "\" t").getFirst().get("rows"));
        }
        return rows;
    }

    private static PolicyClient client(ConfigurableApplicationContext running) {
        return new PolicyClient(running.getEnvironment().getProperty("local.server.port", Integer.class));
    }

    private static ConfigurableApplicationContext start(PolicyDatabase database) {
        Stream<String> own = Stream.concat(Stream.of("--server.port=0"), database.properties().entrySet().stream()
                .map(property -> "--" + property.getKey() + "=" + property.getValue()));
        return new SpringApplicationBuilder(NorthgateApplication.class, PolicyClock.Replacement.class)
                .run(own.toArray(String[]::new));
    }
}
