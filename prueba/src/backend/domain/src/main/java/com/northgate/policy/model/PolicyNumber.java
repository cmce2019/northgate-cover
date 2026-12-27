package com.northgate.policy.domain.model;

import java.util.Locale;
import java.util.Objects;

/** The readable number of a policy. */
public record PolicyNumber(String value) {

    public PolicyNumber {
        Objects.requireNonNull(value, "value");
    }

    public static PolicyNumber of(long sequence) {
        return new PolicyNumber(String.format(Locale.ROOT, "NC-%06d", sequence));
    }
}
