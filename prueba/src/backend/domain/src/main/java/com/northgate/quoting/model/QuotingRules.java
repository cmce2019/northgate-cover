package com.northgate.quoting.domain.model;

/**
 * @param maxStartDaysAhead how many days after today a term may start
 * @param validityDays how many days after today a quote can still be used
 */
public record QuotingRules(int maxStartDaysAhead, int validityDays) {

    public QuotingRules {
        if (maxStartDaysAhead < 0 || validityDays < 1) {
            throw new IllegalArgumentException("A quote is valid for at least one day and never starts in the past");
        }
    }
}
