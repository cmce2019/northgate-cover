package com.northgate.policy.domain;

/** Why a policy has no premium in force on a day. */
public enum NoPremiumReason {
    NOT_STARTED,
    ENDED,
    CANCELLED
}
