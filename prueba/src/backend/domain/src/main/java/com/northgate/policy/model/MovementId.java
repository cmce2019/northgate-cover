package com.northgate.policy.domain.model;

import java.util.Objects;
import java.util.UUID;

public record MovementId(UUID value) {

    public MovementId {
        Objects.requireNonNull(value, "value");
    }
}
