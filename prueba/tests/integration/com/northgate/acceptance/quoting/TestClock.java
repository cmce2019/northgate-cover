package com.northgate.acceptance.quoting;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;

/** A clock that only moves when a test moves it. */
final class TestClock extends Clock {

    private volatile Instant now;

    TestClock(String now) {
        set(now);
    }

    void set(String instant) {
        now = Instant.parse(instant);
    }

    @Override
    public Instant instant() {
        return now;
    }

    @Override
    public ZoneId getZone() {
        return ZoneOffset.UTC;
    }

    @Override
    public Clock withZone(ZoneId zone) {
        return Clock.fixed(now, zone);
    }

    /** Not a {@code @Configuration}: the application scans com.northgate and must not find it in other tests. */
    static class Replacement {

        /** In Madrid it is 10:15 on 23 December. PostgreSQL would round the nanoseconds up. */
        static final String NOW = "2026-12-23T09:15:30.123456789Z";

        @Bean
        @Primary
        TestClock testClock() {
            return new TestClock(NOW);
        }
    }
}
