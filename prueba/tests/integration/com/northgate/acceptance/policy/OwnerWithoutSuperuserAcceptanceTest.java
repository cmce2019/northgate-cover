package com.northgate.acceptance.policy;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.catchThrowable;

import com.northgate.acceptance.Postgres;
import com.northgate.app.Migrations;
import java.io.IOException;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.postgresql.util.PSQLException;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.core.io.Resource;
import org.springframework.core.io.support.PathMatchingResourcePatternResolver;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * The real step of the migrations with an owner like the administrator of Azure, who is not a superuser. The roles belong
 * to the whole server, so each test starts without {@code northgate_app} and with an empty database.
 */
@ExtendWith(OutputCaptureExtension.class)
class OwnerWithoutSuperuserAcceptanceTest {

    private static final String OWNER = "azure_like_owner";
    private static final String OWNER_PASSWORD = UUID.randomUUID().toString();
    private static final String DATABASE = "owned";
    private static final PostgreSQLContainer SERVER = Postgres.create();

    private static final String ATTRIBUTES = """
            select rolcanlogin, rolsuper, rolcreatedb, rolcreaterole, rolreplication, rolbypassrls
            from pg_roles where rolname = '%s'
            """;
    private static final String HISTORY = """
            select installed_rank, version, checksum, installed_by, installed_on, success
            from flyway_schema_history order by installed_rank
            """;
    private static final String TABLES = """
            select c.oid, c.relname, c.relowner::regrole, c.relacl
            from pg_class c where c.relnamespace = 'public'::regnamespace order by c.relname
            """;

    @BeforeAll
    static void start() {
        SERVER.start();
    }

    @AfterAll
    static void stop() {
        SERVER.stop();
    }

    @BeforeEach
    void anOwnerWithItsEmptyDatabaseAndNoBackendUser() throws SQLException {
        asSuperuser("postgres", "drop database if exists " + DATABASE);
        asSuperuser("postgres", "drop role if exists northgate_app");
        asSuperuser("postgres", "drop role if exists " + OWNER);
        asSuperuser("postgres", "create role " + OWNER + " login createdb createrole password '" + OWNER_PASSWORD + "'");
        asSuperuser("postgres", "create database " + DATABASE + " owner " + OWNER);
        // Login and the rights to create databases and roles, and nothing else.
        assertThat(asSuperuser(DATABASE, ATTRIBUTES.formatted(OWNER))).containsExactly("t|f|t|t|f|f");
    }

    @Test
    void E13_AC10_every_migration_runs_with_that_owner_and_a_second_time_nothing_changes() throws Exception {
        String password = UUID.randomUUID().toString();

        migrateAsOwner(password);

        List<String> history = asSuperuser(DATABASE, HISTORY);
        assertThat(history.stream().map(row -> row.split("\\|")[1]).toList()).isEqualTo(versionsOfTheFiles());
        assertThat(history).allSatisfy(row -> assertThat(row).contains("|" + OWNER + "|").endsWith("|t"));
        List<String> tables = asSuperuser(DATABASE, TABLES);
        assertThat(tables).anySatisfy(row -> assertThat(row).contains("|premium_movement|" + OWNER + "|"));

        migrateAsOwner(password);

        assertThat(asSuperuser(DATABASE, HISTORY)).isEqualTo(history);
        assertThat(asSuperuser(DATABASE, TABLES)).isEqualTo(tables);
    }

    @Test
    void E13_AC10_the_backend_user_logs_in_with_its_newest_password_and_has_no_special_right() throws SQLException {
        String first = UUID.randomUUID().toString();
        String second = UUID.randomUUID().toString();

        migrateAsOwner(first);
        assertThat(stateOfALogin(first)).isEqualTo("reads 0 quotes");
        assertThat(asSuperuser(DATABASE, ATTRIBUTES.formatted("northgate_app"))).containsExactly("t|f|f|f|f|f");

        // The three steps of extras/infra/README.md make new passwords each time.
        migrateAsOwner(second);
        assertThat(stateOfALogin(second)).isEqualTo("reads 0 quotes");
        assertThat(stateOfALogin(first)).isEqualTo("28P01");
        assertThat(asSuperuser(DATABASE, ATTRIBUTES.formatted("northgate_app"))).containsExactly("t|f|f|f|f|f");
    }

    /** The owner may give these two itself, so it also takes them away. */
    @Test
    void E13_AC10_the_owner_takes_away_createdb_and_createrole_of_the_backend_user() throws SQLException {
        as(OWNER, OWNER_PASSWORD, DATABASE, "create role northgate_app nologin createdb createrole");
        assertThat(asSuperuser(DATABASE, ATTRIBUTES.formatted("northgate_app"))).containsExactly("f|f|t|t|f|f");

        migrateAsOwner(UUID.randomUUID().toString());

        assertThat(asSuperuser(DATABASE, ATTRIBUTES.formatted("northgate_app"))).containsExactly("t|f|f|f|f|f");
    }

    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
            superuser   | Only roles with the SUPERUSER attribute may alter roles with the SUPERUSER attribute.
            replication | Only roles with the REPLICATION attribute may change the REPLICATION attribute.
            bypassrls   | Only roles with the BYPASSRLS attribute may change the BYPASSRLS attribute.
            """)
    void E13_AC10_another_owner_fails_and_the_log_names_the_attribute_that_the_backend_user_has(
            String attribute, String cause, CapturedOutput output) throws SQLException {
        // Its own role, as after a first run. So only the attribute stops the owner.
        as(OWNER, OWNER_PASSWORD, DATABASE, "create role northgate_app");
        asSuperuser(DATABASE, "alter role northgate_app " + attribute);

        assertThatTheStepFailsAndNames(cause, output);

        // Without the attribute the same owner runs all of them: nothing else was in the way.
        asSuperuser(DATABASE, "alter role northgate_app no" + attribute);
        assertThatCode(() -> migrateAsOwner(UUID.randomUUID().toString())).doesNotThrowAnyException();
        assertThat(migrationsThatRan()).isPositive();
    }

    @ParameterizedTest
    // A role of a superuser, and one that the owner may use but not change.
    @ValueSource(strings = {"", "grant northgate_app to " + OWNER})
    void E13_AC10_another_owner_fails_and_the_log_names_the_admin_option_when_a_superuser_created_the_backend_user(
            String grant, CapturedOutput output) throws SQLException {
        asSuperuser(DATABASE, "create role northgate_app login");
        if (!grant.isEmpty()) {
            asSuperuser(DATABASE, grant);
        }

        assertThatTheStepFailsAndNames(
                "Only roles with the CREATEROLE attribute and the ADMIN option on role \"northgate_app\" may alter this role.", output);

        asSuperuser(DATABASE, "grant northgate_app to " + OWNER + " with admin option");
        assertThatCode(() -> migrateAsOwner(UUID.randomUUID().toString())).doesNotThrowAnyException();
        assertThat(migrationsThatRan()).isPositive();
    }

    /** The cause is read where a person reads it: after {@code Message} in the output of the step. */
    private static void assertThatTheStepFailsAndNames(String cause, CapturedOutput output) throws SQLException {
        List<String> before = asSuperuser(DATABASE, ATTRIBUTES.formatted("northgate_app"));
        String password = UUID.randomUUID().toString();
        int start = output.getAll().length();

        Throwable failure = catchThrowable(() -> migrateAsOwner(password));

        PSQLException error = errorOfPostgres(failure);
        assertThat(error.getSQLState()).isEqualTo("42501");
        assertThat(error.getServerErrorMessage().getDetail()).isNull();
        String log = output.getAll().substring(start);
        // Each entry is one line of JSON, and Flyway writes several lines in one text of it.
        assertThat(log.replace("\\n", "\n").replace("\\\"", "\"").lines().filter(line -> line.startsWith("Message ")).toList())
                .isNotEmpty()
                .allSatisfy(line -> assertThat(line).endsWith(" : ERROR: permission denied to alter role: " + cause));
        // Not with the text in the failure: it could be the password.
        for (String secret : List.of(password, OWNER_PASSWORD, "SCRAM-SHA-256", "northgate.app_password", "nocreatedb", "create role")) {
            assertThat(log.contains(secret)).as("the log has a password, a verifier or a statement").isFalse();
        }
        assertThat(asSuperuser(DATABASE, ATTRIBUTES.formatted("northgate_app"))).isEqualTo(before);
        assertThat(asSuperuser(DATABASE, "select to_regclass('quote')")).containsExactly("null");
        assertThat(migrationsThatRan()).isZero();
    }

    @ParameterizedTest
    @ValueSource(strings = {"superuser", "replication", "bypassrls"})
    void E13_AC10_an_owner_that_is_a_superuser_takes_the_attribute_away(String attribute) throws SQLException {
        asSuperuser(DATABASE, "create role northgate_app login " + attribute);
        assertThat(asSuperuser(DATABASE, ATTRIBUTES.formatted("northgate_app")))
                .containsExactly(switch (attribute) {
                    case "superuser" -> "t|t|f|f|f|f";
                    case "replication" -> "t|f|f|f|t|f";
                    default -> "t|f|f|f|f|t";
                });

        migrate(SERVER.getUsername(), SERVER.getPassword(), UUID.randomUUID().toString());

        assertThat(asSuperuser(DATABASE, ATTRIBUTES.formatted("northgate_app"))).containsExactly("t|f|f|f|f|f");
        assertThat(migrationsThatRan()).isPositive();
    }

    private static void migrateAsOwner(String backendPassword) {
        migrate(OWNER, OWNER_PASSWORD, backendPassword);
    }

    /** With the settings that compose.yaml and the job of Azure give it. */
    private static void migrate(String user, String password, String backendPassword) {
        Migrations.main(new String[] {
            "--spring.flyway.url=" + url(DATABASE) + separator() + "logServerErrorDetail=false",
            "--spring.datasource.url=" + url(DATABASE),
            "--spring.datasource.username=" + user,
            "--spring.datasource.password=" + password,
            "--DB_APP_PASSWORD=" + backendPassword
        });
    }

    private static String url(String database) {
        return SERVER.getJdbcUrl().replaceFirst("/" + SERVER.getDatabaseName() + "(?=$|\\?)", "/" + database);
    }

    private static char separator() {
        return url(DATABASE).contains("?") ? '&' : '?';
    }

    private static List<String> versionsOfTheFiles() throws IOException {
        Resource[] files = new PathMatchingResourcePatternResolver().getResources("classpath*:db/migration/V*.sql");
        assertThat(files).hasSizeGreaterThanOrEqualTo(9);
        return Arrays.stream(files).map(file -> file.getFilename().substring(1, file.getFilename().indexOf("__"))).sorted().toList();
    }

    private static long migrationsThatRan() throws SQLException {
        if (asSuperuser(DATABASE, "select to_regclass('flyway_schema_history')").equals(List.of("null"))) {
            return 0;
        }
        return Long.parseLong(asSuperuser(DATABASE, "select count(*) from flyway_schema_history where version is not null").getFirst());
    }

    /** What the backend user gets with a password. Never the password itself, also not in a failure. */
    private static String stateOfALogin(String password) {
        try {
            return "reads " + as("northgate_app", password, DATABASE, "select count(*) from quote").getFirst() + " quotes";
        } catch (SQLException e) {
            return e.getSQLState();
        }
    }

    private static PSQLException errorOfPostgres(Throwable failure) {
        for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
            if (cause instanceof PSQLException error) {
                return error;
            }
        }
        throw new AssertionError("The step did not fail with an error of PostgreSQL", failure);
    }

    private static List<String> asSuperuser(String database, String sql) throws SQLException {
        return as(SERVER.getUsername(), SERVER.getPassword(), database, sql);
    }

    /** Each row in one text, with a bar between its values. */
    private static List<String> as(String user, String password, String database, String sql) throws SQLException {
        try (Connection connection = DriverManager.getConnection(url(database), user, password);
                var statement = connection.createStatement()) {
            var rows = new ArrayList<String>();
            if (statement.execute(sql)) {
                try (var result = statement.getResultSet()) {
                    while (result.next()) {
                        var row = new ArrayList<String>();
                        for (int column = 1; column <= result.getMetaData().getColumnCount(); column++) {
                            row.add(String.valueOf(result.getString(column)));
                        }
                        rows.add(String.join("|", row));
                    }
                }
            }
            return rows;
        }
    }
}
