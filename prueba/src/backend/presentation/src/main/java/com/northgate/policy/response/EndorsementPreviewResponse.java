package com.northgate.policy.response;

import com.northgate.policy.model.PolicyVersion;
import com.northgate.policy.result.EndorsementPreview;
import java.time.LocalDate;
import java.util.List;

/** {@code EndorsementPreview} in the contract. */
public record EndorsementPreviewResponse(
        LocalDate effectiveDate,
        long daysRemaining,
        long daysInTerm,
        Values before,
        Values after,
        String amount,
        List<Reversal> reversals) {

    public EndorsementPreviewResponse {
        reversals = List.copyOf(reversals);
    }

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
                preview.amount().toString(),
                Reversal.of(preview.reversals()));
    }
}
