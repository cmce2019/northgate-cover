package com.northgate.policy.infrastructure.web.request;

import com.northgate.policy.infrastructure.web.validation.IsoDate;
import com.northgate.shared.Money;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/**
 * {@code EndorsePolicyRequest} in the contract. All fields are text, so that one answer can name every wrong one. The
 * reason loses its outer spaces first, and may have line breaks and tabs (A15).
 */
public record EndorsePolicyRequest(
        @NotBlank @Pattern(regexp = "\\d{1,9}(\\.\\d{1,2})?")
        String insuredValue,

        @NotBlank @IsoDate String effectiveDate,

        @NotBlank @Size(max = 500) @Pattern(regexp = "[\\P{Cc}\\r\\n\\t]*")
        String reason) {

    public EndorsePolicyRequest {
        reason = reason == null ? null : reason.strip();
    }

    /** Only after validation. */
    public Money insuredValueAmount() {
        return Money.of(insuredValue);
    }
}
