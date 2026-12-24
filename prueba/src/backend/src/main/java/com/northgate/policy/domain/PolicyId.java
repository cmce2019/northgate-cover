package com.northgate.policy.domain;

import java.util.Objects;
import java.util.UUID;

public record PolicyId(UUID value) {

    public PolicyId {
        Objects.requireNonNull(value, "value");
    }
}
