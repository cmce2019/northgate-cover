package com.northgate.app;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;

/**
 * The clock of the command that adds the demo data, only there: it stands still at the time it is given, so that a quote
 * or a change can be of an earlier day. The application that serves agents has the clock of the system.
 */
final class DemoClock extends Clock {

    /** Written by the command, read by the threads of the server. */
    private volatile Instant now;

    DemoClock(Instant now) {
        this.now = now;
    }

    void set(Instant instant) {
        now = instant;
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
}
