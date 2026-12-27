package com.northgate.acceptance.rating;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.PremiumRating;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.rating.contract.RatingReference;
import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.Money;
import java.math.BigDecimal;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;

/** Every property with every wrong value, on the rating module. {@link RatingStartupAcceptanceTest} uses the whole API. */
@ExtendWith(OutputCaptureExtension.class)
class RatingConfigurationAcceptanceTest {

    private static final List<String> PROPERTIES = List.of(
            "northgate.rating.rates-per-thousand.office",
            "northgate.rating.rates-per-thousand.retail-shop",
            "northgate.rating.rates-per-thousand.restaurant",
            "northgate.rating.rates-per-thousand.workshop",
            "northgate.rating.loading-threshold",
            "northgate.rating.loading-factor",
            "northgate.rating.minimum-premium",
            "northgate.rating.min-insured-value",
            "northgate.rating.max-insured-value");

    static Stream<String> properties() {
        return PROPERTIES.stream();
    }

    static Stream<Arguments> wrongValues() {
        return PROPERTIES.stream().flatMap(property ->
                Stream.of("", "0", "0.00", "-1.00", "abc").map(value -> Arguments.of(property, value)));
    }

    @ParameterizedTest(name = "{0} missing")
    @MethodSource("properties")
    void E03_AC4_does_not_start_without_a_property(String property, CapturedOutput output) {
        Throwable failure = catchThrowable(() -> RatingContext.startWithout(property).close());

        assertThat(failure).as("start without %s", property).isInstanceOf(Exception.class);
        assertThat(output.getAll()).contains(property);
    }

    @ParameterizedTest(name = "{0}=\"{1}\"")
    @MethodSource("wrongValues")
    void E03_AC4_does_not_start_with_a_wrong_value(String property, String value, CapturedOutput output) {
        Throwable failure = catchThrowable(() -> RatingContext.start("--" + property + "=" + value).close());

        assertThat(failure).as("start with %s=%s", property, value).isInstanceOf(Exception.class);
        assertThat(output.getAll()).contains(property);
    }

    @Test
    void E03_AC4_does_not_start_when_the_lower_limit_is_above_the_upper_one(CapturedOutput output) {
        Throwable failure = catchThrowable(
                () -> RatingContext.start("--northgate.rating.min-insured-value=2000000.01").close());

        assertThat(failure).isInstanceOf(Exception.class);
        assertThat(output.getAll())
                .containsAnyOf("northgate.rating.min-insured-value", "northgate.rating.max-insured-value");
    }

    @Test
    void E03_AC4_starts_when_both_limits_are_equal() {
        try (var context = RatingContext.start("--northgate.rating.min-insured-value=2000000.00")) {
            assertThat(context.getBean(RatingReference.class).minInsuredValue()).isEqualTo(Money.of("2000000.00"));
        }
    }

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
