package com.northgate.quoting.domain.model;

import java.util.Objects;

/** Who did something, as it was known at that moment. */
public record Agent(String id, String name) {

    public Agent {
        Objects.requireNonNull(id, "id");
        Objects.requireNonNull(name, "name");
    }
}
