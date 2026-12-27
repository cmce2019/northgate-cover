package com.northgate.rating.configuration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.northgate.rating.contract.BusinessType;
import com.northgate.shared.Money;
import java.math.BigDecimal;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;

class RatingPropertiesTest {

    private static final RatingProperties.Rates RATES = new RatingProperties.Rates("1.20", "2.10", "3.40", "4.50");

    @Test
    void E03_AC4_builds_the_table_from_the_values() {
        var table = new RatingProperties(RATES, "500000.00", "1.10", "150.00", "10000.00", "2000000.00").toTable();

        assertThat(table.ratesPerThousand()).containsEntry(BusinessType.RETAIL_SHOP, new BigDecimal("2.10"));
        assertThat(table.loadingThreshold()).isEqualTo(Money.of("500000.00"));
        assertThat(table.maxInsuredValue()).isEqualTo(Money.of("2000000.00"));
    }

    /** An amount below half a cent is zero as money. */
    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", " ", "0", "0.001", "-1", "abc"})
    void E03_AC4_names_the_property_with_a_wrong_amount(String value) {
        assertThatThrownBy(() ->
                        new RatingProperties(RATES, "500000.00", "1.10", value, "10000.00", "2000000.00").toTable())
                .hasMessageContaining("northgate.rating.minimum-premium");
    }

    @Test
    void E03_AC4_names_the_property_when_all_rates_are_missing() {
        assertThatThrownBy(() ->
                        new RatingProperties(null, "500000.00", "1.10", "150.00", "10000.00", "2000000.00").toTable())
                .hasMessageContaining("northgate.rating.rates-per-thousand.office");
    }

    @Test
    void E03_AC4_names_both_limits_when_they_are_crossed() {
        assertThatThrownBy(() ->
                        new RatingProperties(RATES, "500000.00", "1.10", "150.00", "10000.01", "10000.00").toTable())
                .hasMessageContaining("northgate.rating.min-insured-value")
                .hasMessageContaining("northgate.rating.max-insured-value");
    }
}
