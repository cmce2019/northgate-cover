package com.northgate.acceptance.policy;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;

/** A clock that only moves when a test moves it. */
final class PolicyClock extends Clock {

    /** In Madrid it is 10:15 on 23 December. */
    static final String START = "2026-12-23T09:15:30.123456789Z";

    private volatile Instant now = Instant.parse(START);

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

        @Bean
        @Primary
        PolicyClock policyClock() {
            return new PolicyClock();
        }
    }
}
