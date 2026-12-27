package com.northgate.policy.application.result;

import com.northgate.policy.domain.model.PolicyVersion;
import com.northgate.shared.Money;
import java.time.LocalDate;

/**
 * What an endorsement would do.
 *
 * @param before the newest version of the policy, to which the difference is calculated
 * @param after the version that the endorsement would add
 * @param amount the one of the movement that the endorsement would add
 */
public record EndorsementPreview(
        LocalDate effectiveDate,
        long daysRemaining,
        long daysInTerm,
        PolicyVersion before,
        PolicyVersion after,
        Money amount) {}
