package com.northgate.quoting.infrastructure.web.request;

import com.northgate.quoting.domain.model.ReviewDecision;
import com.northgate.quoting.infrastructure.web.validation.KnownDecision;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/** All fields are text, so that one answer can name every wrong one. The comment loses its outer spaces first. */
public record ReviewQuoteRequest(
        @NotBlank @KnownDecision String decision,

        @NotBlank @Size(max = 500) @Pattern(regexp = "[\\P{Cc}\\t\\r\\n]*")
        String comment) {

    public ReviewQuoteRequest {
        comment = comment == null ? null : comment.strip();
    }

    /** Only after validation. */
    public ReviewDecision toDecision() {
        return ReviewDecision.valueOf(decision);
    }
}
