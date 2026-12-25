package com.northgate.policy.infrastructure.web.response;

import com.northgate.policy.application.result.EndorsementPreview;
import com.northgate.policy.domain.model.PolicyVersion;
import java.time.LocalDate;

/** {@code EndorsementPreview} in the contract. */
public record EndorsementPreviewResponse(
        LocalDate effectiveDate, long daysRemaining, long daysInTerm, Values before, Values after, String amount) {

    record Values(String insuredValue, String annualPremium) {

        static Values of(PolicyVersion version) {
            return new Values(
                    version.insuredValue().toString(),
                    version.premium().annualPremium().toString());
        }
    }

    public static EndorsementPreviewResponse of(EndorsementPreview preview) {
        return new EndorsementPreviewResponse(
                preview.effectiveDate(),
                preview.daysRemaining(),
                preview.daysInTerm(),
                Values.of(preview.before()),
                Values.of(preview.after()),
                preview.amount().toString());
    }
}
