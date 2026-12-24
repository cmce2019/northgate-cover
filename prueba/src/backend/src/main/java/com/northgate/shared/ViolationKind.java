package com.northgate.shared;

/** Why a request cannot be done. Only the web layer knows which HTTP status each kind has. */
public enum ViolationKind {
    RULE,
    NOT_FOUND,
    CONFLICT,
    STALE
}
