package com.northgate.rating.contract;

import com.northgate.shared.Money;

/** The one premium calculation, so that quotes and endorsements never differ. */
public interface PremiumRating {

    /**
     * @throws com.northgate.shared.BusinessRuleViolation {@code INSURED_VALUE_OUT_OF_RANGE}
     */
    RatedPremium rate(BusinessType type, Money insuredValue);
}
