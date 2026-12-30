package com.northgate.policy.result;

import com.northgate.policy.model.PolicyVersion;
import com.northgate.policy.model.PremiumMovement;
import com.northgate.shared.Money;
import java.time.LocalDate;
import java.util.List;

/**
 * What an endorsement would do.
 *
 * @param before the version in force on that date, to which the difference is calculated
 * @param after the version in force on that date with the endorsement
 * @param amount the sum of the movements that the endorsement would add
 * @param reversals those of them that take back a later endorsement, in that order
 */
public record EndorsementPreview(
        LocalDate effectiveDate,
        long daysRemaining,
        long daysInTerm,
        PolicyVersion before,
        PolicyVersion after,
        Money amount,
        List<PremiumMovement> reversals) {

    public EndorsementPreview {
        reversals = List.copyOf(reversals);
    }
}
