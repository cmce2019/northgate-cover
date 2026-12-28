package com.northgate.policy.request;

import com.northgate.policy.validation.IsoDate;
import com.northgate.policy.validation.MaxCharacters;
import com.northgate.policy.validation.ReadableText;
import com.northgate.shared.Money;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;

/**
 * {@code EndorsePolicyRequest} in the contract. All fields are text, so that one answer can name every wrong one. The
 * amount loses its outer spaces, and the reason is read as {@link ReadableText} says. The reason may have line breaks
 * and tabs (A15).
 */
public record EndorsePolicyRequest(
        @NotBlank @Pattern(regexp = "\\d{1,9}(\\.\\d{1,2})?")
        String insuredValue,

        @NotBlank @IsoDate String effectiveDate,

        @NotBlank @MaxCharacters(500) @Pattern(regexp = "[[^\\p{Cc}\\p{Cs}]\\r\\n\\t]*")
        String reason) {

    public EndorsePolicyRequest {
        reason = ReadableText.of(reason);
        insuredValue = insuredValue == null ? null : insuredValue.strip();
    }

    /** Only after validation. */
    public Money insuredValueAmount() {
        return Money.of(insuredValue);
    }
}
