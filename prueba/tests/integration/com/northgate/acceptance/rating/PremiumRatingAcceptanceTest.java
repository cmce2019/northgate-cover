package com.northgate.acceptance.rating;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.PremiumRating;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.rating.contract.RatingReference;
import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.Money;
import com.northgate.shared.ViolationKind;
import java.math.BigDecimal;
import java.util.Map;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.context.ConfigurableApplicationContext;

class PremiumRatingAcceptanceTest {

    private static ConfigurableApplicationContext context;
    private static PremiumRating rating;
    private static RatingReference reference;

    @BeforeAll
    static void start() {
        context = RatingContext.start();
        rating = context.getBean(PremiumRating.class);
        reference = context.getBean(RatingReference.class);
    }

    @AfterAll
    static void stop() {
        if (context != null) {
            context.close();
        }
    }

    @ParameterizedTest(name = "{0} {1} -> {2}")
    @CsvSource({
        "OFFICE,      10000.00,   150.00",
        "OFFICE,      125000.00,  150.00",
        "OFFICE,      125010.00,  150.01",
        "RESTAURANT,  100000.00,  340.00",
        "RETAIL_SHOP, 300000.00,  630.00",
        "WORKSHOP,    100010.00,  450.05",
        "RETAIL_SHOP, 500000.00,  1050.00",
        "RETAIL_SHOP, 500000.01,  1155.00",
        "RETAIL_SHOP, 600000.00,  1386.00",
        "RESTAURANT,  500007.00,  1870.03",
        "WORKSHOP,    2000000.00, 9900.00"
    })
    void E03_AC1_returns_exact_annual_premium(BusinessType type, String insuredValue, String premium) {
        Money annual = rating.rate(type, Money.of(insuredValue)).annualPremium();

        assertThat(annual.amount()).isEqualTo(new BigDecimal(premium));
    }

    @ParameterizedTest
    @ValueSource(strings = {"9999.99", "2000000.01", "0.00", "-10000.00"})
    void E03_AC2_rejects_insured_value_outside_the_limits(String insuredValue) {
        for (BusinessType type : BusinessType.values()) {
            BusinessRuleViolation violation = catchThrowableOfType(BusinessRuleViolation.class,
                    () -> rating.rate(type, Money.of(insuredValue)));

            assertThat(violation).as("%s %s", type, insuredValue).isNotNull();
            assertThat(violation.code()).isEqualTo("INSURED_VALUE_OUT_OF_RANGE");
            assertThat(violation.kind()).isEqualTo(ViolationKind.RULE);
            assertThat(violation.field()).contains("insuredValue");
            assertThat(violation.params()).isEqualTo(Map.of("min", "10000.00", "max", "2000000.00"));
        }
    }

    @ParameterizedTest
    @CsvSource({
        "OFFICE,      10000.00,   150.00",
        "RETAIL_SHOP, 10000.00,   150.00",
        "RESTAURANT,  10000.00,   150.00",
        "WORKSHOP,    10000.00,   150.00",
        "OFFICE,      2000000.00, 2640.00",
        "RETAIL_SHOP, 2000000.00, 4620.00",
        "RESTAURANT,  2000000.00, 7480.00",
        "WORKSHOP,    2000000.00, 9900.00"
    })
    void E03_AC2_accepts_both_limits_for_every_type(BusinessType type, String insuredValue, String premium) {
        assertThat(rating.rate(type, Money.of(insuredValue)).annualPremium()).isEqualTo(Money.of(premium));
    }

    @ParameterizedTest(name = "{0} {1}: rate {2}, loading {3}, minimum {4}")
    @CsvSource({
        "OFFICE,      10000.00,  1.20, false, true",
        "OFFICE,      125000.00, 1.20, false, false",
        "OFFICE,      125010.00, 1.20, false, false",
        "RETAIL_SHOP, 500000.00, 2.10, false, false",
        "RETAIL_SHOP, 500000.01, 2.10, true,  false",
        "RESTAURANT,  500007.00, 3.40, true,  false",
        "WORKSHOP,    10000.00,  4.50, false, true"
    })
    void E03_AC3_says_what_was_applied(
            BusinessType type, String insuredValue, String rate, boolean loading, boolean minimum) {
        AppliedRating applied = rating.rate(type, Money.of(insuredValue)).applied();

        assertThat(applied).isEqualTo(new AppliedRating(new BigDecimal(rate), Money.of("500000.00"),
                new BigDecimal("1.10"), Money.of("150.00"), loading, minimum));
    }

    /** Before rounding, the last two premiums are below the minimum. After it, they are equal to it. */
    @ParameterizedTest(name = "{0} {1} -> {2}, minimum {3}")
    @CsvSource({
        "OFFICE, 124995.83, 150.00, true",
        "OFFICE, 124995.84, 150.00, false",
        "OFFICE, 124999.99, 150.00, false"
    })
    void E03_AC3_compares_the_rounded_premium_with_the_minimum(
            BusinessType type, String insuredValue, String premium, boolean minimum) {
        assertThat(rating.rate(type, Money.of(insuredValue))).isEqualTo(new RatedPremium(Money.of(premium),
                new AppliedRating(new BigDecimal("1.20"), Money.of("500000.00"), new BigDecimal("1.10"),
                        Money.of("150.00"), false, minimum)));
    }

    @Test
    void ARC_14_reference_rates_are_exact_and_cannot_be_changed() {
        Map<BusinessType, BigDecimal> rates = reference.ratesPerThousand();

        assertThat(rates).containsExactlyInAnyOrderEntriesOf(Map.of(
                BusinessType.OFFICE, new BigDecimal("1.20"),
                BusinessType.RETAIL_SHOP, new BigDecimal("2.10"),
                BusinessType.RESTAURANT, new BigDecimal("3.40"),
                BusinessType.WORKSHOP, new BigDecimal("4.50")));
        assertThat(reference.minInsuredValue()).isEqualTo(Money.of("10000.00"));
        assertThat(reference.maxInsuredValue()).isEqualTo(Money.of("2000000.00"));
        assertThatThrownBy(() -> rates.put(BusinessType.OFFICE, BigDecimal.ONE))
                .isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(() -> rates.remove(BusinessType.OFFICE))
                .isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(rates::clear).isInstanceOf(UnsupportedOperationException.class);
    }
}
