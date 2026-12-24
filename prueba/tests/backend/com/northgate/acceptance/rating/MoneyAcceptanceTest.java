package com.northgate.acceptance.rating;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.northgate.shared.Money;
import java.math.BigDecimal;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class MoneyAcceptanceTest {

    @Test
    void E03_AC5_amounts_with_different_scale_are_equal() {
        assertThat(Money.of("1.0")).isEqualTo(Money.of("1.00")).hasSameHashCodeAs(Money.of("1.00"));
        assertThat(new Money(new BigDecimal("1"))).isEqualTo(Money.of("1.00"));
    }

    @ParameterizedTest
    @CsvSource({"2.005, 2.01", "2.0049, 2.00", "2.015, 2.02", "-2.005, -2.01", "7, 7.00"})
    void E03_AC5_rounds_half_up_to_two_decimals(String amount, String rounded) {
        assertThat(Money.of(amount).amount()).isEqualTo(new BigDecimal(rounded));
    }

    @Test
    void E03_AC5_rejects_a_null_amount() {
        assertThatThrownBy(() -> new Money(null)).isInstanceOf(RuntimeException.class);
        assertThatThrownBy(() -> Money.of(null)).isInstanceOf(RuntimeException.class);
    }

    @ParameterizedTest
    @CsvSource({"2E+6, 2000000.00", "1050, 1050.00", "0, 0.00", "-379.73, -379.73"})
    void E03_AC5_text_has_two_decimals_and_no_exponent(String amount, String text) {
        assertThat(Money.of(amount)).hasToString(text);
    }

    @Test
    void E03_AC5_calculates_and_compares_exactly() {
        assertThat(Money.of("0.10").plus(Money.of("0.20"))).isEqualTo(Money.of("0.30"));
        assertThat(Money.of("630.00").minus(Money.of("1386.00"))).isEqualTo(Money.of("-756.00"));
        assertThat(Money.of("376.96").negate()).isEqualTo(Money.of("-376.96"));
        assertThat(Money.of("500000.01").compareTo(Money.of("500000.00"))).isPositive();
        assertThat(Money.of("1.0").compareTo(Money.of("1.00"))).isZero();
    }
}
