package com.northgate.rating.service;

import static com.northgate.rating.model.Tables.RATES;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.rating.model.Tables;
import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.Money;
import com.northgate.shared.ViolationKind;
import java.math.BigDecimal;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

class PremiumCalculatorTest {

    private final PremiumCalculator calculator = new PremiumCalculator(Tables.table(RATES));

    @ParameterizedTest(name = "{0} {1} -> {2}")
    @CsvSource({
        "OFFICE,      10000.00,   150.00,  false, true",
        "OFFICE,      124995.83,  150.00,  false, true",
        "OFFICE,      124995.84,  150.00,  false, false",
        "OFFICE,      125000.00,  150.00,  false, false",
        "OFFICE,      125010.00,  150.01,  false, false",
        "WORKSHOP,    100010.00,  450.05,  false, false",
        "RETAIL_SHOP, 300000.00,  630.00,  false, false",
        "RETAIL_SHOP, 500000.00,  1050.00, false, false",
        "RETAIL_SHOP, 500000.01,  1155.00, true,  false",
        "RETAIL_SHOP, 600000.00,  1386.00, true,  false",
        "RESTAURANT,  500007.00,  1870.03, true,  false",
        "WORKSHOP,    2000000.00, 9900.00, true,  false"
    })
    void E03_AC1_E03_AC3_calculates_the_premium_and_says_what_applied(
            BusinessType type, String insuredValue, String premium, boolean loading, boolean minimum) {
        assertThat(calculator.rate(type, Money.of(insuredValue)))
                .isEqualTo(new RatedPremium(
                        Money.of(premium),
                        new AppliedRating(
                                RATES.get(type),
                                Money.of("500000.00"),
                                new BigDecimal("1.10"),
                                Money.of("150.00"),
                                loading,
                                minimum)));
    }

    @ParameterizedTest
    @ValueSource(strings = {"9999.99", "2000000.01"})
    void E03_AC2_rejects_an_insured_value_outside_the_limits(String insuredValue) {
        var violation = catchThrowableOfType(
                BusinessRuleViolation.class, () -> calculator.rate(BusinessType.OFFICE, Money.of(insuredValue)));

        assertThat(violation).isNotNull();
        assertThat(violation.code()).isEqualTo("INSURED_VALUE_OUT_OF_RANGE");
        assertThat(violation.kind()).isEqualTo(ViolationKind.RULE);
        assertThat(violation.field()).contains("insuredValue");
        assertThat(violation.params()).isEqualTo(Map.of("min", "10000.00", "max", "2000000.00"));
    }

    @Test
    void E03_AC2_accepts_both_limits() {
        assertThat(calculator.rate(BusinessType.OFFICE, Money.of("10000.00")).annualPremium())
                .isEqualTo(Money.of("150.00"));
        assertThat(calculator.rate(BusinessType.OFFICE, Money.of("2000000.00")).annualPremium())
                .isEqualTo(Money.of("2640.00"));
    }
}
