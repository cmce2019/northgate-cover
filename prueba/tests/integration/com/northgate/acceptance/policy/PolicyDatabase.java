package com.northgate.acceptance.policy;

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
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.function.Supplier;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** A PostgreSQL of its own, used with the user of the application. */
final class PolicyDatabase implements AutoCloseable {

    private final PostgreSQLContainer container = Postgres.create();

    PolicyDatabase() {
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
                Map<String, String> row = new HashMap<>();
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

    /** Everything that PostgreSQL has written to its log. */
    String log() {
        return container.getLogs();
    }

    /** The statements that PostgreSQL has ended with SQLState 57014, by its log. The limit of a lock has another text. */
    long cancelledStatements() {
        return log().lines().filter(line -> line.contains("ERROR:  canceling statement due to user request")).count();
    }

    /** The number of policies, versions, movements and keys. */
    Map<String, String> totals() {
        return query("""
                select (select count(*) from policy) as policies, (select count(*) from policy_version) as versions,
                    (select count(*) from premium_movement) as movements, (select count(*) from idempotency_record) as keys
                """).getFirst();
    }

    /** The policies, versions, movements and keys of one quote, for example {@code 1 1 1 1}. */
    String totalsOf(String quoteId) {
        return query("""
                select concat_ws(' ', count(*),
                    (select count(*) from policy_version v join policy p on p.id = v.policy_id where p.quote_id = ?::uuid),
                    (select count(*) from premium_movement m join policy p on p.id = m.policy_id where p.quote_id = ?::uuid),
                    (select count(*) from idempotency_record i join policy p on p.id = i.policy_id where p.quote_id = ?::uuid))
                    as totals from policy where quote_id = ?::uuid
                """, quoteId, quoteId, quoteId, quoteId).getFirst().get("totals");
    }

    /**
     * Locks the quotes, sends the requests, and lets the quotes go when every request waits for one. So the requests
     * are always inside their transactions at the same time.
     */
    List<HttpResponse<String>> together(
            List<String> quoteIds, List<Supplier<CompletableFuture<HttpResponse<String>>>> requests) throws Exception {
        List<CompletableFuture<HttpResponse<String>>> answers;
        try (Connection connection = connect()) {
            connection.setAutoCommit(false);
            for (String quoteId : quoteIds) {
                try (PreparedStatement lock = prepare(connection, "select id from quote where id = ?::uuid for update", quoteId)) {
                    assertThat(lock.executeQuery().next()).isTrue();
                }
            }
            answers = requests.stream().map(Supplier::get).toList();
            long limit = System.nanoTime() + Duration.ofSeconds(10).toNanos();
            while (waiting() < requests.size() && System.nanoTime() < limit) {
                Thread.sleep(20);
            }
            assertThat(waiting()).as("requests that wait for a locked quote").isEqualTo(requests.size());
            connection.rollback();
        }
        return answers.stream().map(CompletableFuture::join).toList();
    }

    @Override
    public void close() {
        container.stop();
    }

    /** The requests that wait for a lock of another transaction. */
    int waiting() {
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
