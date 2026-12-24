package com.northgate.acceptance.review;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Postgres;
import java.net.http.HttpResponse;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.CompletableFuture;
import java.util.function.Supplier;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** A PostgreSQL of its own, used with the user of the application. */
final class ReviewDatabase implements AutoCloseable {

    private final PostgreSQLContainer container = Postgres.create();

    ReviewDatabase() {
        container.start();
    }

    /** The connection of the application, as Spring properties. */
    Map<String, String> properties() {
        return Map.of("spring.datasource.url", container.getJdbcUrl(), "spring.datasource.username",
                container.getUsername(), "spring.datasource.password", container.getPassword());
    }

    List<Map<String, String>> query(String sql, String... parameters) {
        try (Connection connection = connect(); PreparedStatement statement = prepare(connection, sql, parameters);
                ResultSet result = statement.executeQuery()) {
            List<Map<String, String>> rows = new ArrayList<>();
            while (result.next()) {
                Map<String, String> row = new TreeMap<>();
                for (int i = 1; i <= result.getMetaData().getColumnCount(); i++) {
                    row.put(result.getMetaData().getColumnLabel(i), result.getString(i));
                }
                rows.add(row);
            }
            return rows;
        } catch (SQLException e) {
            throw new AssertionError(sql, e);
        }
    }

    void execute(String sql, String... parameters) throws SQLException {
        try (Connection connection = connect(); PreparedStatement statement = prepare(connection, sql, parameters)) {
            statement.execute();
        }
    }

    Map<String, String> quote(String quoteId) {
        List<Map<String, String>> rows = query("select * from quote where id = ?::uuid", quoteId);
        assertThat(rows).hasSize(1);
        return rows.getFirst();
    }

    /** The stored reasons, with the ID of each row: a row that is written again is not the same. */
    List<Map<String, String>> reasons(String quoteId) {
        return query("select * from quote_review_reason where quote_id = ?::uuid order by code", quoteId);
    }

    /** Everything that a rejected request must not change. */
    List<Object> stored(String quoteId) {
        return List.of(quote(quoteId), reasons(quoteId), query("""
                select (select count(*) from policy) as policies, (select count(*) from policy_version) as versions,
                    (select count(*) from premium_movement) as movements, (select count(*) from idempotency_record) as keys
                """));
    }

    /** Locks the quote, sends the requests, and lets it go when every request waits for it. */
    List<HttpResponse<String>> together(
            String quoteId, List<Supplier<CompletableFuture<HttpResponse<String>>>> requests) throws Exception {
        List<CompletableFuture<HttpResponse<String>>> answers;
        try (Connection connection = connect()) {
            connection.setAutoCommit(false);
            try (PreparedStatement lock = prepare(connection, "select id from quote where id = ?::uuid for update", quoteId)) {
                assertThat(lock.executeQuery().next()).isTrue();
            }
            answers = requests.stream().map(Supplier::get).toList();
            long limit = System.nanoTime() + Duration.ofSeconds(10).toNanos();
            while (waiting() < requests.size() && System.nanoTime() < limit) {
                Thread.sleep(20);
            }
            assertThat(waiting()).as("requests that wait for the locked quote").isEqualTo(requests.size());
            connection.rollback();
        }
        return answers.stream().map(CompletableFuture::join).toList();
    }

    @Override
    public void close() {
        container.stop();
    }

    private int waiting() {
        return Integer.parseInt(query("""
                select count(*) as total from pg_stat_activity
                where wait_event_type = 'Lock' and datname = current_database()
                """).getFirst().get("total"));
    }

    private static PreparedStatement prepare(Connection connection, String sql, String... parameters) throws SQLException {
        PreparedStatement statement = connection.prepareStatement(sql);
        for (int i = 0; i < parameters.length; i++) {
            statement.setString(i + 1, parameters[i]);
        }
        return statement;
    }

    private Connection connect() throws SQLException {
        return DriverManager.getConnection(container.getJdbcUrl(), container.getUsername(), container.getPassword());
    }
}
