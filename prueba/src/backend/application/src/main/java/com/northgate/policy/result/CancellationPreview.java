package com.northgate.policy.application.result;

import com.northgate.policy.domain.model.PremiumMovement;
import com.northgate.shared.Money;
import java.time.LocalDate;
import java.util.List;

/**
 * What a cancellation would do.
 *
 * @param lastDayWithCover {@code null} when the policy would never give cover
 * @param refund the amount of the CANCELLATION movement that the cancellation would add
 * @param reversals the ENDORSEMENT movements that it would add before that one, in that order
 * @param total the sum of all of them
 */
public record CancellationPreview(
        LocalDate effectiveDate,
        long daysRemaining,
        long daysInTerm,
        LocalDate lastDayWithCover,
        Money refund,
        List<PremiumMovement> reversals,
        Money total) {

    public CancellationPreview {
        reversals = List.copyOf(reversals);
    }
}
