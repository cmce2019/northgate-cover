package com.northgate.app;

import com.northgate.quoting.application.port.IdGenerator;
import java.security.SecureRandom;
import java.time.Clock;
import java.util.UUID;
import org.springframework.stereotype.Component;

/** UUID version 7: 48 bits of milliseconds, then random bits. Ordered by time, so indexes stay compact. */
@Component
class UuidV7Generator implements IdGenerator, com.northgate.policy.application.port.IdGenerator {

    private static final long VERSION = 0x7000L;
    private static final long VARIANT = 0x8000_0000_0000_0000L;

    private final Clock clock;
    private final SecureRandom random = new SecureRandom();

    UuidV7Generator(Clock clock) {
        this.clock = clock;
    }

    @Override
    public UUID newId() {
        long high = clock.instant().toEpochMilli() << 16 | VERSION | random.nextInt(1 << 12);
        long low = VARIANT | random.nextLong() >>> 2;
        return new UUID(high, low);
    }
}
