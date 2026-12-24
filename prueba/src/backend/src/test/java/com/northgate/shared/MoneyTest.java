package com.northgate.shared;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import org.junit.jupiter.api.Test;

class MoneyTest {

    @Test
    void E03_AC5_normalizes_to_two_decimals_half_up() {
        assertThat(new Money(new BigDecimal("2.005")).amount()).isEqualTo(new BigDecimal("2.01"));
        assertThat(Money.of("1.0")).isEqualTo(Money.of("1.00"));
    }

    @Test
    void E03_AC5_rejects_a_null_amount() {
        assertThatThrownBy(() -> new Money(null)).isInstanceOf(NullPointerException.class);
    }

    @Test
    void E03_AC5_calculates_exactly_and_writes_plain_text() {
        assertThat(Money.of("0.10").plus(Money.of("0.20"))).isEqualTo(Money.of("0.30"));
        assertThat(Money.of("1.00").minus(Money.of("1.01")))
                .isEqualTo(Money.of("0.01").negate());
        assertThat(Money.of("1.00").compareTo(Money.of("1.01"))).isNegative();
        assertThat(Money.of("2E+6")).hasToString("2000000.00");
    }
}
