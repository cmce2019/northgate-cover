package com.northgate.app;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.support.PostgresContainers;
import java.sql.DriverManager;
import java.sql.SQLException;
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
            "--spring.flyway.init-sqls=set northgate.app_password = '" + password + "'"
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

    @Test
    void S16_AC3_creates_the_tables_sets_the_password_and_ends_also_a_second_time() throws SQLException {
        String password = UUID.randomUUID().toString();

        migrate(password);

        assertThat(readAsTheBackend(password)).isEqualTo("northgate_app");

        String next = UUID.randomUUID().toString();
        migrate(next);

        assertThat(readAsTheBackend(next)).isEqualTo("northgate_app");
    }
}
