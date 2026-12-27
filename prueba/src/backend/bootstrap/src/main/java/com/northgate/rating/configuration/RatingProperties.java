package com.northgate.rating.infrastructure;

import com.northgate.rating.api.BusinessType;
import com.northgate.rating.domain.model.RatingTable;
import com.northgate.shared.Money;
import java.math.BigDecimal;
import java.util.Map;
import org.springframework.boot.context.properties.ConfigurationProperties;

/** The values as text, so that a wrong one is reported with the name of its property. */
@ConfigurationProperties(RatingProperties.PREFIX)
record RatingProperties(
        Rates ratesPerThousand,
        String loadingThreshold,
        String loadingFactor,
        String minimumPremium,
        String minInsuredValue,
        String maxInsuredValue) {

    static final String PREFIX = "northgate.rating";

    record Rates(String office, String retailShop, String restaurant, String workshop) {}

    RatingTable toTable() {
        Rates rates = ratesPerThousand == null ? new Rates(null, null, null, null) : ratesPerThousand;
        Money min = amount("min-insured-value", minInsuredValue);
        Money max = amount("max-insured-value", maxInsuredValue);
        if (min.compareTo(max) > 0) {
            throw new IllegalStateException(PREFIX + ".min-insured-value is above " + PREFIX + ".max-insured-value");
        }
        return new RatingTable(
                Map.of(
                        BusinessType.OFFICE, number("rates-per-thousand.office", rates.office()),
                        BusinessType.RETAIL_SHOP, number("rates-per-thousand.retail-shop", rates.retailShop()),
                        BusinessType.RESTAURANT, number("rates-per-thousand.restaurant", rates.restaurant()),
                        BusinessType.WORKSHOP, number("rates-per-thousand.workshop", rates.workshop())),
                amount("loading-threshold", loadingThreshold),
                number("loading-factor", loadingFactor),
                amount("minimum-premium", minimumPremium),
                min,
                max);
    }

    private static Money amount(String property, String value) {
        Money amount = new Money(number(property, value));
        if (amount.amount().signum() <= 0) {
            throw wrong(property, value, null);
        }
        return amount;
    }

    private static BigDecimal number(String property, String value) {
        if (value == null) {
            throw wrong(property, value, null);
        }
        try {
            BigDecimal number = new BigDecimal(value);
            if (number.signum() <= 0) {
                throw wrong(property, value, null);
            }
            return number;
        } catch (NumberFormatException e) {
            throw wrong(property, value, e);
        }
    }

    private static IllegalStateException wrong(String property, String value, Throwable cause) {
        return new IllegalStateException(
                PREFIX + "." + property + " must be a positive number, but is "
                        + (value == null ? "missing" : "\"" + value + "\""),
                cause);
    }
}
