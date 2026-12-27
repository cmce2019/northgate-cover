package com.northgate.policy.domain.model;

import java.time.LocalDate;

public enum PolicyStatus {
    ACTIVE,
    CANCELLED,
    EXPIRED;

    /**
     * A cancellation decides it, whenever it takes effect. Otherwise the term is over after its last day.
     *
     * @param cancelledFrom {@code null} when the policy is not cancelled
     */
    public static PolicyStatus of(LocalDate cancelledFrom, LocalDate termEnd, LocalDate today) {
        if (cancelledFrom != null) {
            return CANCELLED;
        }
        return today.isAfter(termEnd) ? EXPIRED : ACTIVE;
    }
}
