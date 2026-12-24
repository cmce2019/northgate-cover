package com.northgate.acceptance.policy;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** Always shows the start of {@link PolicyClock}. A test can make it wait, as an API that is busy in a transaction. */
final class PausingClock extends Clock {

    private static final int LONGEST_PAUSE_SECONDS = 30;

    private volatile CountDownLatch end = new CountDownLatch(0);
    private volatile BooleanSupplier start = () -> true;

    /** Until {@link #resume}, a transaction that asks for the time gets no answer. */
    void pauseTransactions() {
        pauseTransactionsWhen(() -> true);
    }

    /** The same, but only for a transaction that asks when the condition is true: an issue also asks before its lock. */
    void pauseTransactionsWhen(BooleanSupplier condition) {
        start = condition;
        end = new CountDownLatch(1);
    }

    void resume() {
        end.countDown();
    }

    @Override
    public Instant instant() {
        if (TransactionSynchronizationManager.isActualTransactionActive() && end.getCount() > 0 && start.getAsBoolean()) {
            waitForTheEnd();
        }
        return Instant.parse(PolicyClock.START);
    }

    private void waitForTheEnd() {
        try {
            if (!end.await(LONGEST_PAUSE_SECONDS, TimeUnit.SECONDS)) {
                throw new IllegalStateException("The test did not resume the clock");
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    @Override
    public ZoneId getZone() {
        return ZoneOffset.UTC;
    }

    @Override
    public Clock withZone(ZoneId zone) {
        return Clock.fixed(instant(), zone);
    }

    /** Not a {@code @Configuration}: the application scans com.northgate and must not find it in other tests. */
    static class Replacement {

        @Bean
        @Primary
        PausingClock pausingClock() {
            return new PausingClock();
        }
    }
}
