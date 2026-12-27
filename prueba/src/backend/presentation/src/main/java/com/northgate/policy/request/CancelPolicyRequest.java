package com.northgate.policy.infrastructure.web.request;

import com.northgate.policy.infrastructure.web.validation.IsoDate;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/** {@code CancelPolicyRequest} in the contract, with the rules of the fields of an endorsement. */
public record CancelPolicyRequest(
        @NotBlank @IsoDate String effectiveDate,

        @NotBlank @Size(max = 500) @Pattern(regexp = "[\\P{Cc}\\r\\n\\t]*")
        String reason) {

    public CancelPolicyRequest {
        reason = reason == null ? null : reason.strip();
    }
}
