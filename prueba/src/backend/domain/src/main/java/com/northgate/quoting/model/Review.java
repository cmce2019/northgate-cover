package com.northgate.quoting.domain.model;

import java.time.Instant;
import java.util.Objects;

/** What another agent decided about a quote, and why. */
public record Review(ReviewDecision decision, String comment, Agent reviewer, Instant reviewedAt) {

    public Review {
        Objects.requireNonNull(decision, "decision");
        Objects.requireNonNull(comment, "comment");
        Objects.requireNonNull(reviewer, "reviewer");
        Objects.requireNonNull(reviewedAt, "reviewedAt");
    }
}
