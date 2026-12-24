package com.northgate.app;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.northgate.support.PostgresContainers;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.Base64;
import java.util.UUID;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** The step of the migrations, with the settings that compose.yaml gives it. */
class MigrationsTest {

    private static final PostgreSQLContainer DATABASE = PostgresContainers.create();

    @BeforeAll
    static void start() {
        DATABASE.start();
    }

    @AfterAll
    static void stop() {
        DATABASE.stop();
    }

    private static void migrate(String password) {
        Migrations.main(new String[] {
            "--spring.datasource.url=" + DATABASE.getJdbcUrl(),
            "--spring.datasource.username=" + DATABASE.getUsername(),
            "--spring.datasource.password=" + DATABASE.getPassword(),
            "--DB_APP_PASSWORD=" + password
        });
    }

    private static String readAsTheBackend(String password) throws SQLException {
        try (var connection = DriverManager.getConnection(DATABASE.getJdbcUrl(), "northgate_app", password);
                var statement = connection.createStatement();
                var result =
                        statement.executeQuery("select current_user from quote right join (values (1)) v on true")) {
            result.next();
            return result.getString(1);
        }
    }

    /** As the owner, who is also the superuser of this database. */
    private static String asOwner(String sql) throws SQLException {
        try (var connection = DriverManager.getConnection(
                        DATABASE.getJdbcUrl(), DATABASE.getUsername(), DATABASE.getPassword());
                var statement = connection.createStatement()) {
            if (!statement.execute(sql)) {
                return "";
            }
            try (var result = statement.getResultSet()) {
                result.next();
                return result.getString(1);
            }
        }
    }

    private static String storedPassword() throws SQLException {
        return asOwner("select rolpassword from pg_authid where rolname = 'northgate_app'");
    }

    /** The example of RFC 7677, whose server signature the stored key and the server key give. */
    @Test
    void S16_AC3_calculates_the_verifier_that_PostgreSQL_stores() {
        byte[] salt = Base64.getDecoder().decode("W22ZaJ0SNY7soEsUEjb6gQ==");

        assertThat(Migrations.verifier("pencil", salt))
                .isEqualTo("SCRAM-SHA-256$4096:W22ZaJ0SNY7soEsUEjb6gQ==$WG5d8oPm3OtcPnkdi4Uo7BkeZkBFzpcXkuLmtbsT4qY="
                        + ":wfPLwcE6nTWhTAmQ7tl2KeoiWGPlZqQxSrmfPwDl2dU=");
    }

    @Test
    void S16_AC3_creates_the_tables_sets_the_password_and_ends_also_a_second_time() throws SQLException {
        String password = UUID.randomUUID().toString();

        migrate(password);

        assertThat(readAsTheBackend(password)).isEqualTo("northgate_app");
        String first = storedPassword();

        migrate(password);

        // Another salt, so another verifier of the same password.
        assertThat(storedPassword()).startsWith("SCRAM-SHA-256$4096:").isNotEqualTo(first);
        assertThat(readAsTheBackend(password)).isEqualTo("northgate_app");
    }

    @Test
    void S16_AC3_a_password_with_quotes_dollar_backslash_and_space_logs_in() throws SQLException {
        String password = UUID.randomUUID() + "'\"$ \\" + UUID.randomUUID();

        migrate(password);

        assertThat(readAsTheBackend(password)).isEqualTo("northgate_app");
        // Only the state: the message of a failure must not have a password.
        assertThat(catchThrowableOfType(SQLException.class, () -> readAsTheBackend(password + "x"))
                        .getSQLState())
                .isEqualTo("28P01");
    }

    @Test
    void S16_AC3_PostgreSQL_gets_only_the_verifier() throws SQLException {
        String password = UUID.randomUUID().toString();
        asOwner("alter database " + DATABASE.getDatabaseName() + " set log_statement = 'all'");
        try {
            migrate(password);
        } finally {
            asOwner("alter database " + DATABASE.getDatabaseName() + " reset log_statement");
        }

        String log = DATABASE.getLogs();
        assertThat(log.contains("set northgate.app_password = 'SCRAM-SHA-256$4096:"))
                .as("the log has the statement of the step")
                .isTrue();
        assertThat(log.contains(password)).as("the log has the password").isFalse();
    }

    @Test
    void S16_AC3_without_a_password_the_user_keeps_the_one_that_it_has() throws SQLException {
        migrate(UUID.randomUUID().toString());
        String before = storedPassword();

        migrate("");

        assertThat(storedPassword().equals(before)).isTrue();
    }
}
