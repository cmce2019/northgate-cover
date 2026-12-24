package com.northgate.quoting.domain.model;

import java.time.LocalDate;

public enum QuoteStatus {
    READY,
    PENDING_REVIEW,
    REJECTED,
    EXPIRED,
    ISSUED;

    /**
     * The status on a day: the first that applies of issued, rejected, expired, waiting for review and ready. A
     * function of stored values, so that a list needs no aggregate to show it.
     */
    public static QuoteStatus of(boolean issued, ReviewStatus review, LocalDate validUntil, LocalDate today) {
        if (issued) {
            return ISSUED;
        }
        if (review == ReviewStatus.REJECTED) {
            return REJECTED;
        }
        if (today.isAfter(validUntil)) {
            return EXPIRED;
        }
        return review == ReviewStatus.PENDING ? PENDING_REVIEW : READY;
    }
}
