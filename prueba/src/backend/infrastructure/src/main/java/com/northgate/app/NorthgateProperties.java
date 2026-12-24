package com.northgate.app;

import java.time.DateTimeException;
import java.time.ZoneId;
import org.springframework.boot.context.properties.ConfigurationProperties;

/** The settings that belong to no module. A wrong one stops the start and is named. */
@ConfigurationProperties("northgate")
record NorthgateProperties(String timeZone, Agent agent) {

    private static final int LONGEST_AGENT_VALUE = 255;

    NorthgateProperties {
        zoneOf(timeZone);
        require("northgate.agent.id", agent == null ? null : agent.id());
        require("northgate.agent.name", agent == null ? null : agent.name());
    }

    record Agent(String id, String name) {}

    ZoneId zone() {
        return zoneOf(timeZone);
    }

    private static ZoneId zoneOf(String name) {
        String message = "northgate.time-zone must be a time zone such as Europe/Madrid, but is \"" + name + "\"";
        if (name == null || name.isBlank()) {
            throw new IllegalStateException(message);
        }
        try {
            return ZoneId.of(name);
        } catch (DateTimeException e) {
            // Without the cause: the report of a failed start shows only the innermost message, which must name the
            // property.
            throw new IllegalStateException(message);
        }
    }

    private static void require(String property, String value) {
        if (value == null || value.isBlank() || value.length() > LONGEST_AGENT_VALUE) {
            throw new IllegalStateException(property + " must have from 1 to " + LONGEST_AGENT_VALUE + " characters");
        }
    }
}
