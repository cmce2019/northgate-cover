package com.northgate.quoting.request;

import com.northgate.quoting.model.ReviewDecision;
import com.northgate.quoting.validation.KnownDecision;
import com.northgate.quoting.validation.MaxCharacters;
import com.northgate.quoting.validation.ReadableText;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;

/** All fields are text, so that one answer can name every wrong one. The comment is read as {@link ReadableText} says. */
public record ReviewQuoteRequest(
        @NotBlank @KnownDecision String decision,

        @NotBlank @MaxCharacters(500) @Pattern(regexp = "[[^\\p{Cc}\\p{Cs}]\\r\\n\\t]*")
        String comment) {

    public ReviewQuoteRequest {
        comment = ReadableText.of(comment);
    }

    /** Only after validation. */
    public ReviewDecision toDecision() {
        return ReviewDecision.valueOf(decision);
    }
}
