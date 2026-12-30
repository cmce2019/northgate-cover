package com.northgate.acceptance.policy;

import static org.assertj.core.api.Assertions.assertThat;

import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.SQLException;
import java.sql.Statement;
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
