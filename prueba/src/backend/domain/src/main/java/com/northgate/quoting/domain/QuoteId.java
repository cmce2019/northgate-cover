package com.northgate.quoting.domain;

import java.util.Objects;
import java.util.UUID;

public record QuoteId(UUID value) {

    public QuoteId {
        Objects.requireNonNull(value, "value");
    }
}
