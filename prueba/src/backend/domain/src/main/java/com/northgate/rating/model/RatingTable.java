package com.northgate.rating.model;

import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.RatingReference;
import com.northgate.shared.Money;
import java.math.BigDecimal;
import java.util.Map;

/** The rating values in force: a positive rate for every type, positive amounts and ordered limits. */
public record RatingTable(
        Map<BusinessType, BigDecimal> ratesPerThousand,
        Money loadingThreshold,
        BigDecimal loadingFactor,
        Money minimumPremium,
        Money minInsuredValue,
        Money maxInsuredValue)
        implements RatingReference {

    public RatingTable {
        ratesPerThousand = Map.copyOf(ratesPerThousand);
        for (BusinessType type : BusinessType.values()) {
            requirePositive(ratesPerThousand.get(type), "rate of " + type);
        }
        requirePositive(loadingThreshold.amount(), "loading threshold");
        requirePositive(loadingFactor, "loading factor");
        requirePositive(minimumPremium.amount(), "minimum premium");
        requirePositive(minInsuredValue.amount(), "lower limit of the insured value");
        requirePositive(maxInsuredValue.amount(), "upper limit of the insured value");
        if (minInsuredValue.compareTo(maxInsuredValue) > 0) {
            throw new IllegalArgumentException("The lower limit of the insured value is above the upper one");
        }
    }

    private static void requirePositive(BigDecimal value, String name) {
        if (value == null || value.signum() <= 0) {
            throw new IllegalArgumentException("The " + name + " must be positive");
        }
    }
}
