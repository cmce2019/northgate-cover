package com.northgate.quoting.domain.model;

/** Where a quote stands with its review. Expiry and issue do not change it. */
public enum ReviewStatus {
    NOT_REQUIRED,
    PENDING,
    APPROVED,
    REJECTED
}
