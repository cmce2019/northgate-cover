package com.northgate.acceptance.policy;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.time.Duration;
import java.util.List;
import java.util.Map;

/** The lock of one policy or quote, or of every policy, held by a transaction of the test until it is closed. */
final class RowLock implements AutoCloseable {

    private final PolicyDatabase database;
    private final Connection connection;

    private RowLock(PolicyDatabase database, Connection connection) {
        this.database = database;
        this.connection = connection;
    }

    static RowLock ofPolicy(PolicyDatabase database, String id) throws SQLException {
        return lock(database, "select id from policy where id = ?::uuid for update", id);
    }

    static RowLock ofQuote(PolicyDatabase database, String id) throws SQLException {
        return lock(database, "select id from quote where id = ?::uuid for update", id);
    }

    /** The complete table, so that also a read waits. */
    static RowLock ofEveryPolicy(PolicyDatabase database) throws SQLException {
        Connection connection = connect(database);
        try (Statement lock = connection.createStatement()) {
            lock.execute("set local lock_timeout = '15s'");
            lock.execute("lock table policy in access exclusive mode");
            return new RowLock(database, connection);
        } catch (SQLException e) {
            connection.close();
            throw e;
        }
    }

    /**
     * Waits until a request waits for this lock, and cancels its statement. Only a statement that waits for this lock is
     * cancelled, and only one.
     */
    void cancelTheStatementThatWaits() throws SQLException, InterruptedException {
        String holder;
        try (Statement statement = connection.createStatement();
                ResultSet found = statement.executeQuery("select pg_backend_pid()")) {
            found.next();
            holder = found.getString(1);
        }
        long limit = System.nanoTime() + Duration.ofSeconds(10).toNanos();
        List<Map<String, String>> cancelled = List.of();
        while (cancelled.isEmpty()) {
            assertThat(System.nanoTime()).as("a statement waits for the lock in 10 s").isLessThan(limit);
            Thread.sleep(20);
            cancelled = database.query("""
                    select pg_cancel_backend(pid)::text as sent from pg_stat_activity
                    where wait_event_type = 'Lock' and backend_type = 'client backend' and ?::int = any(pg_blocking_pids(pid))
                    """, holder);
        }
        assertThat(cancelled).as("cancelled statements").containsExactly(Map.of("sent", "true"));
    }

    /** Waits for a row that another transaction has locked, but never for ever. */
    private static RowLock lock(PolicyDatabase database, String select, String id) throws SQLException {
        Connection connection = connect(database);
        try {
            try (Statement limit = connection.createStatement(); PreparedStatement lock = connection.prepareStatement(select)) {
                limit.execute("set local lock_timeout = '15s'");
                lock.setString(1, id);
                assertThat(lock.executeQuery().next()).as("%s exists", id).isTrue();
            }
            return new RowLock(database, connection);
        } catch (SQLException | AssertionError e) {
            connection.close();
            throw e;
        }
    }

    private static Connection connect(PolicyDatabase database) throws SQLException {
        Map<String, String> properties = database.properties();
        Connection connection = DriverManager.getConnection(properties.get("spring.datasource.url"),
                properties.get("spring.datasource.username"), properties.get("spring.datasource.password"));
        connection.setAutoCommit(false);
        return connection;
    }

    @Override
    public void close() throws SQLException {
        connection.rollback();
        connection.close();
    }
}
