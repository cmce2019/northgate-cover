package com.northgate.quoting.domain.model;

import com.northgate.shared.Money;
import java.util.Objects;

/** A reason for a review, with the threshold that applied when the quote was created. */
public record ReviewReason(ReviewReasonCode code, Money threshold) {

    public ReviewReason {
        Objects.requireNonNull(code, "code");
        Objects.requireNonNull(threshold, "threshold");
    }
}
