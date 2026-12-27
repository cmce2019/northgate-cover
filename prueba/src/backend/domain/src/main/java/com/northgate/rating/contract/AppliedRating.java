package com.northgate.rating.contract;

import com.northgate.shared.Money;
import java.math.BigDecimal;

/**
 * The values used for one premium.
 *
 * @param minimumApplied only when the minimum raised the premium
 */
public record AppliedRating(
        BigDecimal ratePerThousand,
        Money loadingThreshold,
        BigDecimal loadingFactor,
        Money minimumPremium,
        boolean loadingApplied,
        boolean minimumApplied) {}
