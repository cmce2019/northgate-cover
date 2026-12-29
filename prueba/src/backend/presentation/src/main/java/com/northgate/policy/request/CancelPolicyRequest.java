package com.northgate.policy.request;

import com.northgate.shared.validation.IsoDate;
import com.northgate.shared.validation.MaxCharacters;
import com.northgate.shared.validation.ReadableText;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Pattern;

/** {@code CancelPolicyRequest} in the contract, with the rules of the fields of an endorsement. */
public record CancelPolicyRequest(
        @NotBlank @IsoDate String effectiveDate,

        @NotBlank @MaxCharacters(500) @Pattern(regexp = "[[^\\p{Cc}\\p{Cs}]\\r\\n\\t]*")
        String reason) {

    public CancelPolicyRequest {
        reason = ReadableText.of(reason);
    }
}
