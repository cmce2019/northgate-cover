package com.northgate.app;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.support.PostgresContainers;
import com.zaxxer.hikari.HikariDataSource;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import javax.sql.DataSource;
import org.flywaydb.core.api.callback.Callback;
import org.flywaydb.core.api.callback.Context;
import org.flywaydb.core.api.callback.Event;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** What the connections of the API and the connection of the migrations really got. */
@SpringBootTest
@Import(ConnectionLimitsTest.MigrationConnection.class)
class ConnectionLimitsTest {

    private static final PostgreSQLContainer DATABASE = PostgresContainers.create();

    @BeforeAll
    static void startDatabase() {
        DATABASE.start();
    }

    @AfterAll
    static void stopDatabase() {
        DATABASE.stop();
    }

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        registry.add("spring.datasource.url", DATABASE::getJdbcUrl);
        registry.add("spring.datasource.username", DATABASE::getUsername);
        registry.add("spring.datasource.password", DATABASE::getPassword);
    }

    record Limits(String lock, String transaction, int answerMillis) {

        static Limits of(Connection connection) throws SQLException {
            return new Limits(
                    setting(connection, "lock_timeout"),
                    setting(connection, "transaction_timeout"),
                    connection.getNetworkTimeout());
        }

        private static String setting(Connection connection, String name) throws SQLException {
            try (Statement statement = connection.createStatement();
                    ResultSet result = statement.executeQuery("show " + name)) {
                result.next();
                return result.getString(1);
            }
        }
    }

    @TestConfiguration(proxyBeanMethods = false)
    static class MigrationConnection {

        static final List<Limits> SEEN = new ArrayList<>();

        @Bean
        Callback beforeMigrations() {
            return new Callback() {
                @Override
                public boolean supports(Event event, Context context) {
                    return event == Event.BEFORE_MIGRATE;
                }

                @Override
                public boolean canHandleInTransaction(Event event, Context context) {
                    return true;
                }

                @Override
                public void handle(Event event, Context context) {
                    try {
                        SEEN.add(Limits.of(context.getConnection()));
                    } catch (SQLException e) {
                        throw new IllegalStateException(e);
                    }
                }

                @Override
                public String getCallbackName() {
                    return "limits";
                }
            };
        }
    }

    @Autowired
    DataSource connections;

    @Test
    void S13_AC2_S13_AC4_S13_AC6_a_connection_of_the_api_has_every_limit() throws SQLException {
        try (Connection connection = connections.getConnection()) {
            assertThat(Limits.of(connection)).isEqualTo(new Limits("3s", "5s", 6000));
        }
        HikariDataSource pool = connections.unwrap(HikariDataSource.class);
        assertThat(pool.getMaximumPoolSize()).isEqualTo(10);
        assertThat(pool.getConnectionTimeout()).isEqualTo(2000);
    }

    @Test
    void S13_AC4_a_migration_has_no_limit() {
        assertThat(MigrationConnection.SEEN).containsExactly(new Limits("0", "0", 0));
    }
}
