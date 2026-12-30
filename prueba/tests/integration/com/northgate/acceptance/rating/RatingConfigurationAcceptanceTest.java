package com.northgate.acceptance.rating;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.PremiumRating;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.Money;
import java.math.BigDecimal;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.boot.test.system.OutputCaptureExtension;

/** Every property with every wrong value, on the rating module. {@link RatingStartupAcceptanceTest} uses the whole API. */
@ExtendWith(OutputCaptureExtension.class)
class RatingConfigurationAcceptanceTest {
    @Test
    void E03_AC3_uses_and_reports_the_configured_values() {
        try (var context = RatingContext.start(
                "--northgate.rating.rates-per-thousand.office=2.00",
                "--northgate.rating.loading-threshold=100000.00",
                "--northgate.rating.loading-factor=1.50",
                "--northgate.rating.minimum-premium=250.00",
                "--northgate.rating.min-insured-value=20000.00",
                "--northgate.rating.max-insured-value=300000.00")) {
            PremiumRating rating = context.getBean(PremiumRating.class);

            assertThat(rating.rate(BusinessType.OFFICE, Money.of("200000.00"))).isEqualTo(new RatedPremium(
                    Money.of("600.00"), applied(true, false)));
            assertThat(rating.rate(BusinessType.OFFICE, Money.of("100000.00"))).isEqualTo(new RatedPremium(
                    Money.of("250.00"), applied(false, true)));
            BusinessRuleViolation violation = catchThrowableOfType(BusinessRuleViolation.class,
                    () -> rating.rate(BusinessType.OFFICE, Money.of("19999.99")));
            assertThat(violation).isNotNull();
            assertThat(violation.params()).isEqualTo(Map.of("min", "20000.00", "max", "300000.00"));
        }
    }

    private static AppliedRating applied(boolean loading, boolean minimum) {
        return new AppliedRating(new BigDecimal("2.00"), Money.of("100000.00"), new BigDecimal("1.50"),
                Money.of("250.00"), loading, minimum);
    }
}
