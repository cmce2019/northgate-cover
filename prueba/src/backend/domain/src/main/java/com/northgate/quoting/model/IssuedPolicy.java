package com.northgate.quoting.domain.model;

import java.util.Objects;
import java.util.UUID;

/** The policy of a quote. The quote module knows no more about it. */
public record IssuedPolicy(UUID id, String number) {

    public IssuedPolicy {
        Objects.requireNonNull(id, "id");
        Objects.requireNonNull(number, "number");
    }
}
