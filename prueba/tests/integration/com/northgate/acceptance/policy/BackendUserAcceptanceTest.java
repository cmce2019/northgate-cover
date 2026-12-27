package com.northgate.acceptance.policy;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

import com.northgate.acceptance.Postgres;
import com.northgate.app.NorthgateApplication;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.boot.builder.SpringApplicationBuilder;
import org.springframework.context.ConfigurableApplicationContext;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * What PostgreSQL lets the user of the backend do. The owner creates the tables, and the running API uses the other
 * user, as in compose.yaml. The movement of these tests is the one that the API adds.
 */
class BackendUserAcceptanceTest {

    private static final String OWNER = "northgate";
    private static final String BACKEND = "northgate_app";
    private static final String PASSWORD = UUID.randomUUID().toString();
    private static final PostgreSQLContainer DATABASE = Postgres.create().withUsername(OWNER);

    /** The list of the story. A migration that adds a table, a column that changes or a sequence also changes it. */
    private static final Map<String, String> PERMISSIONS = new TreeMap<>(Map.of(
            "table quote", readAddAndUpdate("policy_id", "policy_number", "review_comment", "review_status",
                    "reviewed_at", "reviewed_by_id", "reviewed_by_name", "version"),
            "table policy", readAddAndUpdate("cancelled_from", "version"),
            "table policy_version", readAddAndUpdate("reversed"),
            "table quote_review_reason", readAddAndUpdate(),
            "table premium_movement", readAddAndUpdate(),
            "table idempotency_record", readAddAndUpdate(),
            "table flyway_schema_history", "",
            "sequence policy_number_seq", "USAGE"));

    private static ConfigurableApplicationContext api;

    @BeforeAll
    static void issueAPolicyWithTheBackendUser() throws SQLException {
        DATABASE.start();
        api = new SpringApplicationBuilder(NorthgateApplication.class, PolicyClock.Replacement.class).run(
                "--server.port=0",
                "--spring.datasource.url=" + DATABASE.getJdbcUrl(),
                "--spring.datasource.username=" + BACKEND,
                "--spring.datasource.password=" + PASSWORD,
                "--spring.flyway.user=" + OWNER,
                "--spring.flyway.password=" + DATABASE.getPassword(),
                "--spring.flyway.init-sqls=set northgate.app_password = '" + PASSWORD + "'");
        var client = new PolicyClient(api.getEnvironment().getProperty("local.server.port", Integer.class));
        client.issued(client.retailQuote("Protected Shop", "2026-12-23"));
        assertThat(asOwner("select type, amount from premium_movement")).containsExactly("ISSUE|630.00");
    }

    @AfterAll
    static void stop() {
        if (api != null) {
            api.close();
        }
        DATABASE.stop();
    }

    // S16_AC1

    @Test
    void S16_AC1_the_backend_user_has_no_special_right_and_no_other_role() throws SQLException {
        assertThat(asOwner("""
                select rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
                from pg_roles where rolname = 'northgate_app'
                """)).containsExactly("t|f|f|f|f|f");
        assertThat(asOwner("select roleid::regrole from pg_auth_members where member = 'northgate_app'::regrole")).isEmpty();
    }

    @ParameterizedTest(name = "{0}")
    @CsvSource(delimiter = ';', value = {
        "update premium_movement set amount = 0; permission denied for table premium_movement",
        "update premium_movement set reason = 'Another'; permission denied for table premium_movement",
        "delete from premium_movement; permission denied for table premium_movement",
        "truncate premium_movement; permission denied for table premium_movement",
        "alter table premium_movement disable trigger all; must be owner of",
        "alter table premium_movement disable trigger user; must be owner of",
        "alter table premium_movement disable trigger premium_movement_no_update_or_delete; must be owner of",
        "drop trigger premium_movement_no_update_or_delete on premium_movement; must be owner of",
        "drop trigger premium_movement_no_truncate on premium_movement; must be owner of",
        "alter table premium_movement alter column reason drop not null; must be owner of",
        "alter table policy add column other integer; must be owner of",
        "alter table premium_movement owner to northgate_app; must be owner of",
        "drop table premium_movement; must be owner of",
        "drop table quote cascade; must be owner of",
        "create table other (id integer); permission denied for schema public",
        "set role northgate; permission denied",
        "set session authorization northgate; permission denied",
        "set session_replication_role = replica; permission denied",
        "alter role northgate_app superuser; permission denied",
        "alter role northgate_app createrole; permission denied",
    })
    void S16_AC1_the_backend_user_cannot_change_the_history_or_the_tables(String statement, String error) throws SQLException {
        assertRejected(statement, error);
    }

    @Test
    void S16_AC1_the_backend_user_cannot_replace_the_function_of_the_trigger() throws SQLException {
        assertRejected("""
                create or replace function reject_premium_movement_change() returns trigger language plpgsql as $$
                begin return new; end; $$
                """, "permission denied for schema public");
    }

    @ParameterizedTest
    @ValueSource(strings = {"update premium_movement set amount = 0", "delete from premium_movement", "truncate premium_movement"})
    void S16_AC1_a_movement_is_also_protected_without_its_triggers(String statement) throws SQLException {
        List<String> triggers = asOwner("""
                select tgname, pg_get_triggerdef(oid) from pg_trigger
                where tgrelid = 'premium_movement'::regclass and not tgisinternal
                """);
        assertThat(triggers).hasSizeGreaterThanOrEqualTo(2);
        try {
            for (String trigger : triggers) {
                change("drop trigger " + trigger.split("\\|", 2)[0] + " on premium_movement");
            }
            // Nothing else stops it: the owner can do it now.
            change("begin; " + statement + "; rollback");

            assertRejected(statement, "permission denied for table premium_movement");
        } finally {
            for (String trigger : triggers) {
                String definition = trigger.split("\\|", 2)[1];
                change(definition.replaceFirst("^CREATE TRIGGER", "CREATE OR REPLACE TRIGGER"));
            }
        }
    }

    // S16_AC2

    @Test
    void S16_AC2_the_backend_user_has_exactly_the_permissions_of_the_list() throws SQLException {
        assertThat(permissions()).isEqualTo(PERMISSIONS);
    }

    /** Each change makes the comparison above fail. Without this, a check that sees nothing would pass. */
    @ParameterizedTest(name = "{0}")
    @CsvSource(delimiter = ';', value = {
        "create table other (id integer); drop table other; table other",
        "create view other as select amount from premium_movement; drop view other; table other",
        "create sequence other; drop sequence other; sequence other",
        "grant update (amount) on premium_movement to northgate_app; revoke update (amount) on premium_movement from northgate_app; table premium_movement",
        "grant update on policy_version to northgate_app; revoke update on policy_version from northgate_app; table policy_version",
        "grant delete on quote to public; revoke delete on quote from public; table quote",
        "grant select on flyway_schema_history to northgate_app; revoke select on flyway_schema_history from northgate_app; table flyway_schema_history",
        "grant update on policy_number_seq to northgate_app; revoke update on policy_number_seq from northgate_app; sequence policy_number_seq",
    })
    void S16_AC2_the_check_finds_a_new_table_and_another_permission(String change, String undo, String place) throws SQLException {
        change(change);
        try {
            Map<String, String> found = permissions();
            assertThat(found).containsKey(place);
            assertThat(found.get(place)).isNotEqualTo(PERMISSIONS.get(place));
            found.remove(place);
            assertThat(PERMISSIONS).as("the rest is as in the list").containsAllEntriesOf(found);
        } finally {
            // Revoking the update of a whole table also revokes the one of its columns.
            change(undo);
            change("grant update (reversed) on policy_version to northgate_app");
        }
    }

    @ParameterizedTest(name = "{0}")
    @CsvSource(delimiter = ';', value = {
        "delete from quote; quote",
        "delete from quote_review_reason; quote_review_reason",
        "delete from policy; policy",
        "delete from policy_version; policy_version",
        "delete from idempotency_record; idempotency_record",
        "delete from flyway_schema_history; flyway_schema_history",
        "update policy_version set insured_value = 1; policy_version",
        "update policy_version set annual_premium = 1; policy_version",
        "update policy_version set effective_from = '2026-12-24'; policy_version",
    })
    void S16_AC2_the_backend_user_deletes_nothing_and_changes_no_amount(String statement, String table) throws SQLException {
        assertRejected(statement, "permission denied for table " + table);
    }

    /** PostgreSQL rejects the statement of the backend user, and its data, tables, triggers and rights stay the same. */
    private static void assertRejected(String statement, String error) throws SQLException {
        List<String> before = everything();
        try (Connection connection = DriverManager.getConnection(DATABASE.getJdbcUrl(), BACKEND, PASSWORD);
                Statement sql = connection.createStatement()) {
            assertThat(catchThrowable(() -> sql.execute(statement)))
                    .as(statement).isInstanceOf(SQLException.class).hasMessageContaining(error);
        }
        assertThat(everything()).isEqualTo(before);
    }

    private static List<String> everything() throws SQLException {
        List<String> found = new ArrayList<>();
        for (String table : List.of("quote", "policy", "policy_version", "premium_movement", "idempotency_record")) {
            List<String> rows = asOwner("select to_jsonb(t) from " + table + " t order by id");
            assertThat(rows).as(table).isNotEmpty();
            found.addAll(rows);
        }
        found.addAll(asOwner("""
                select c.relname, c.relkind, c.relowner::regrole, a.attname, a.attnotnull
                from pg_class c left join pg_attribute a on a.attrelid = c.oid and a.attnum > 0
                where c.relnamespace = 'public'::regnamespace order by c.relname, a.attnum
                """));
        found.addAll(asOwner("""
                select t.tgname, t.tgenabled, p.proname, p.prosrc from pg_trigger t join pg_proc p on p.oid = t.tgfoid
                where not t.tgisinternal order by t.tgname
                """));
        found.addAll(asOwner("select * from pg_roles where rolname = 'northgate_app'"));
        return found;
    }

    /** What the user can really do, also through PUBLIC or another role, with every table and sequence of the schema. */
    private static Map<String, String> permissions() throws SQLException {
        Map<String, String> found = new TreeMap<>();
        for (String row : asOwner("""
                select c.relname, concat_ws(' ',
                    (select string_agg(p, ' ' order by p) from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE',
                            'REFERENCES', 'TRIGGER', 'MAINTAIN', 'SELECT WITH GRANT OPTION', 'INSERT WITH GRANT OPTION']) p
                        where has_table_privilege('northgate_app', c.oid, p)),
                    (select string_agg(p || '(' || a.attname || ')', ' ' order by p, a.attname)
                        from pg_attribute a, unnest(array['SELECT', 'INSERT', 'UPDATE', 'REFERENCES', 'UPDATE WITH GRANT OPTION']) p
                        where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
                            and has_column_privilege('northgate_app', c.oid, a.attnum, p)
                            and not has_table_privilege('northgate_app', c.oid, p)))
                from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
                """)) {
            String[] nameAndRights = row.split("\\|", 2);
            found.put("table " + nameAndRights[0], nameAndRights[1]);
        }
        for (String row : asOwner("""
                select c.relname, concat_ws(' ', (select string_agg(p, ' ' order by p)
                    from unnest(array['USAGE', 'SELECT', 'UPDATE', 'USAGE WITH GRANT OPTION']) p
                    where has_sequence_privilege('northgate_app', c.oid, p)))
                from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'S'
                """)) {
            String[] nameAndRights = row.split("\\|", 2);
            found.put("sequence " + nameAndRights[0], nameAndRights[1]);
        }
        return found;
    }

    /** The columns in alphabetical order. */
    private static String readAddAndUpdate(String... columns) {
        return String.join(" ", Stream.concat(Stream.of("INSERT", "SELECT"),
                Stream.of(columns).map(column -> "UPDATE(" + column + ")")).toList());
    }

    /** The rows, with {@code |} between the columns. */
    private static List<String> asOwner(String query) throws SQLException {
        try (Connection connection = DATABASE.createConnection(""); Statement sql = connection.createStatement();
                ResultSet result = sql.executeQuery(query)) {
            List<String> rows = new ArrayList<>();
            while (result.next()) {
                List<String> row = new ArrayList<>();
                for (int i = 1; i <= result.getMetaData().getColumnCount(); i++) {
                    row.add(result.getString(i));
                }
                rows.add(String.join("|", row.stream().map(String::valueOf).toList()));
            }
            return rows;
        }
    }

    private static void change(String statement) throws SQLException {
        try (Connection connection = DATABASE.createConnection(""); Statement sql = connection.createStatement()) {
            sql.execute(statement);
        }
    }
}
