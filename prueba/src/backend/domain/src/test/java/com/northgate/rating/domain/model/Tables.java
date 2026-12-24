package com.northgate.rating.domain.model;

import com.northgate.rating.api.BusinessType;
import com.northgate.shared.Money;
import java.math.BigDecimal;
import java.util.Map;

/** The delivered rating values, for the tests of the domain. */
public final class Tables {

    public static final Map<BusinessType, BigDecimal> RATES = Map.of(
            BusinessType.OFFICE, new BigDecimal("1.20"),
            BusinessType.RETAIL_SHOP, new BigDecimal("2.10"),
            BusinessType.RESTAURANT, new BigDecimal("3.40"),
            BusinessType.WORKSHOP, new BigDecimal("4.50"));

    private Tables() {}

    public static RatingTable table(Map<BusinessType, BigDecimal> rates) {
        return table(rates, "500000.00", "1.10", "150.00", "10000.00", "2000000.00");
    }

    public static RatingTable table(
            Map<BusinessType, BigDecimal> rates,
            String threshold,
            String factor,
            String minimum,
            String min,
            String max) {
        return new RatingTable(
                rates, Money.of(threshold), new BigDecimal(factor), Money.of(minimum), Money.of(min), Money.of(max));
    }
}
