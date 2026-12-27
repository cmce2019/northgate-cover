package com.northgate.acceptance.policy;

import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.hibernate.resource.jdbc.spi.StatementInspector;
import org.springframework.boot.hibernate.autoconfigure.HibernatePropertiesCustomizer;
import org.springframework.context.annotation.Bean;

/**
 * Stops one request just before one of its SQL statements, until the test lets it go. Hibernate calls it before each
 * statement, on the thread of the request. It follows one request at a time, and every other one runs as usual.
 */
final class StatementStop implements StatementInspector {

    private static final int LIMIT_SECONDS = 60;

    private volatile Stop current;

    /** Follows the next request that sends a statement, and stops it before its statement with this number, from 1. */
    void before(int number) {
        current = new Stop(number, 1, "");
    }

    /**
     * Follows the first request that looks for its key a second time, and counts from that statement. That is the one
     * that lost against another request with the same key.
     */
    void beforeInTheOneThatLooksForItsKeyAgain(int number) {
        current = new Stop(number, 2, "from idempotency_record");
    }

    /** Waits until the request is stopped, or until it ends without that. */
    boolean stops(CompletableFuture<?> end) throws Exception {
        Stop stop = current;
        CompletableFuture.anyOf(stop.reached, end).get(LIMIT_SECONDS, TimeUnit.SECONDS);
        return stop.reached.isDone();
    }

    /** The statements of the followed request until now. */
    List<String> statements() {
        return List.copyOf(current.statements);
    }

    /** Lets the request go, if it is stopped, and follows no request any more. */
    void letGo() {
        Stop stop = current;
        current = null;
        if (stop != null) {
            stop.released.complete(null);
        }
    }

    @Override
    public String inspect(String sql) {
        Stop stop = current;
        if (stop != null) {
            stop.next(sql);
        }
        return sql;
    }

    private static final class Stop {

        private final int number;
        private final int firstAt;
        private final String firstWith;
        private final Map<Thread, Integer> seen = new ConcurrentHashMap<>();
        private final AtomicReference<Thread> followed = new AtomicReference<>();
        private final List<String> statements = new CopyOnWriteArrayList<>();
        private final CompletableFuture<Void> reached = new CompletableFuture<>();
        private final CompletableFuture<Void> released = new CompletableFuture<>();

        /** Follows the first thread that sends for the time {@code firstAt} a statement with {@code firstWith}. */
        Stop(int number, int firstAt, String firstWith) {
            this.number = number;
            this.firstAt = firstAt;
            this.firstWith = firstWith;
        }

        void next(String sql) {
            Thread thread = Thread.currentThread();
            if (followed.get() == null && sql.contains(firstWith) && seen.merge(thread, 1, Integer::sum) == firstAt) {
                followed.compareAndSet(null, thread);
            }
            if (followed.get() != thread) {
                return;
            }
            statements.add(sql);
            if (statements.size() == number) {
                reached.complete(null);
                // A limit only for a test that fails: it always lets the request go.
                released.orTimeout(LIMIT_SECONDS, TimeUnit.SECONDS).join();
            }
        }
    }

    /** Not a {@code @Configuration}: the application scans com.northgate and must not find it in other tests. */
    static class Installed {

        @Bean
        StatementStop statementStop() {
            return new StatementStop();
        }

        @Bean
        HibernatePropertiesCustomizer callsTheStatementStop(StatementStop stop) {
            return properties -> properties.put("hibernate.session_factory.statement_inspector", stop);
        }
    }
}
