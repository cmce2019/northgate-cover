package com.northgate.rating.domain.service;

import com.northgate.rating.api.AppliedRating;
import com.northgate.rating.api.BusinessType;
import com.northgate.rating.api.PremiumRating;
import com.northgate.rating.api.RatedPremium;
import com.northgate.rating.domain.error.InsuredValueOutOfRange;
import com.northgate.rating.domain.model.RatingTable;
import com.northgate.shared.Money;
import java.math.BigDecimal;

public final class PremiumCalculator implements PremiumRating {

    private final RatingTable table;

    public PremiumCalculator(RatingTable table) {
        this.table = table;
    }

    @Override
    public RatedPremium rate(BusinessType type, Money insuredValue) {
        if (insuredValue.compareTo(table.minInsuredValue()) < 0
                || insuredValue.compareTo(table.maxInsuredValue()) > 0) {
            throw new InsuredValueOutOfRange(table.minInsuredValue(), table.maxInsuredValue());
        }
        BigDecimal rate = table.ratesPerThousand().get(type);
        boolean loading = insuredValue.compareTo(table.loadingThreshold()) > 0;
        // Moving the point divides by 1,000 exactly. Only Money rounds, once, after the loading.
        BigDecimal exact = insuredValue.amount().multiply(rate).movePointLeft(3);
        Money rounded = new Money(loading ? exact.multiply(table.loadingFactor()) : exact);
        // The rounded premium is compared, because it is the one the agent sees.
        boolean minimum = rounded.compareTo(table.minimumPremium()) < 0;
        return new RatedPremium(
                minimum ? table.minimumPremium() : rounded,
                new AppliedRating(
                        rate,
                        table.loadingThreshold(),
                        table.loadingFactor(),
                        table.minimumPremium(),
                        loading,
                        minimum));
    }
}
