package com.northgate.quoting.infrastructure.configuration;

import com.northgate.quoting.domain.model.QuotingRules;
import org.springframework.boot.context.properties.ConfigurationProperties;

/** The values as text, so that a wrong one is reported with the name of its property. */
@ConfigurationProperties(QuotingProperties.PREFIX)
record QuotingProperties(String validityDays, String maxStartDaysAhead) {

    static final String PREFIX = "northgate.quoting";

    QuotingRules toRules() {
        return new QuotingRules(
                atLeast(0, "max-start-days-ahead", maxStartDaysAhead), atLeast(1, "validity-days", validityDays));
    }

    private static int atLeast(int least, String property, String value) {
        String message = PREFIX + "." + property + " must be a whole number of at least " + least + ", but is "
                + (value == null ? "missing" : "\"" + value + "\"");
        try {
            int number = Integer.parseInt(value);
            if (number < least) {
                throw new IllegalStateException(message);
            }
            return number;
        } catch (NumberFormatException e) {
            throw new IllegalStateException(message, e);
        }
    }
}
