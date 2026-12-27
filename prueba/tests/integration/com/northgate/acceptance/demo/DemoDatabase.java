package com.northgate.acceptance.demo;

import com.northgate.acceptance.Postgres;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** One PostgreSQL for every case, because each start of one takes seconds. {@link #empty()} makes it a new copy again. */
final class DemoDatabase implements AutoCloseable {

    private final PostgreSQLContainer container = Postgres.create();

    DemoDatabase() {
        container.start();
    }

    String[] arguments(String... more) {
        List<String> arguments = new ArrayList<>(List.of("--spring.datasource.url=" + container.getJdbcUrl(),
                "--spring.datasource.username=" + container.getUsername(), "--spring.datasource.password=" + container.getPassword()));
        arguments.addAll(List.of(more));
        return arguments.toArray(String[]::new);
    }

    /** The same settings for another process. */
    Map<String, String> environment() {
        return Map.of("SPRING_DATASOURCE_URL", container.getJdbcUrl(), "SPRING_DATASOURCE_USERNAME", container.getUsername(),
                "SPRING_DATASOURCE_PASSWORD", container.getPassword());
    }

    /** Only here, as the superuser of a database of a test: the trigger that protects the movements does not run. */
    void empty() {
        execute("set session_replication_role = replica; truncate " + String.join(", ", tables())
                + "; alter sequence policy_number_seq restart; set session_replication_role = origin");
    }

    /** Every row of every table, as text. */
    Map<String, List<String>> everything() {
        Map<String, List<String>> rows = new TreeMap<>();
        for (String table : tables()) {
            rows.put(table, column("select t::text from " + table + " t order by 1"));
        }
        return rows;
    }

    int count(String table) {
        return Integer.parseInt(column("select count(*) from " + table).getFirst());
    }

    /** The first column of the answer. */
    List<String> column(String sql) {
        try (Connection connection = connect(); var statement = connection.createStatement(); var result = statement.executeQuery(sql)) {
            List<String> values = new ArrayList<>();
            while (result.next()) {
                values.add(result.getString(1));
            }
            return values;
        } catch (SQLException e) {
            throw new AssertionError(sql, e);
        }
    }

    void execute(String sql) {
        try (Connection connection = connect(); var statement = connection.createStatement()) {
            statement.execute(sql);
        } catch (SQLException e) {
            throw new AssertionError(sql, e);
        }
    }

    private List<String> tables() {
        return column("""
                select table_name from information_schema.tables
                where table_schema = 'public' and table_type = 'BASE TABLE' and table_name <> 'flyway_schema_history' order by 1
                """);
    }

    private Connection connect() throws SQLException {
        return DriverManager.getConnection(container.getJdbcUrl(), container.getUsername(), container.getPassword());
    }

    @Override
    public void close() {
        container.stop();
    }
}
