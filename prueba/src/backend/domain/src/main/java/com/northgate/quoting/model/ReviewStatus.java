package com.northgate.quoting.model;

/** Where a quote stands with its review. Expiry and issue do not change it. */
public enum ReviewStatus {
    NOT_REQUIRED,
    PENDING,
    APPROVED,
    REJECTED
}
