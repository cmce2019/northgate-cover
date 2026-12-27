package com.northgate.policy.domain.model;

import com.northgate.rating.api.RatedPremium;
import com.northgate.shared.Money;
import java.time.LocalDate;

/**
 * What was insured and at which premium, from a day on.
 *
 * @param reversed the endorsement that made this version was undone
 */
public record PolicyVersion(
        int number, Money insuredValue, RatedPremium premium, LocalDate effectiveFrom, boolean reversed) {

    PolicyVersion asReversed() {
        return new PolicyVersion(number, insuredValue, premium, effectiveFrom, true);
    }
}
