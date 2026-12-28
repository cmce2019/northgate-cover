package com.northgate.rating.model;

import static com.northgate.rating.model.Tables.RATES;
import static com.northgate.rating.model.Tables.table;
import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowable;

import com.northgate.rating.contract.BusinessType;
import java.math.BigDecimal;
import java.util.EnumMap;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;

class RatingTableTest {

    @Test
    void ARC_14_keeps_an_immutable_copy_of_the_rates() {
        Map<BusinessType, BigDecimal> source = new EnumMap<>(RATES);
        RatingTable table = table(source);
        source.put(BusinessType.OFFICE, BigDecimal.TEN);

        assertThat(table.ratesPerThousand()).isEqualTo(RATES);
        assertThatThrownBy(() -> table.ratesPerThousand().put(BusinessType.OFFICE, BigDecimal.ONE))
                .isInstanceOf(UnsupportedOperationException.class);
    }

    @ParameterizedTest
    @EnumSource(BusinessType.class)
    void E03_AC4_needs_a_rate_for_every_type(BusinessType type) {
        Map<BusinessType, BigDecimal> rates = new EnumMap<>(RATES);
        rates.remove(type);

        assertThatThrownBy(() -> table(rates)).isInstanceOf(IllegalArgumentException.class);
    }

    @ParameterizedTest
    @ValueSource(strings = {"0", "-0.01"})
    void E03_AC4_rejects_a_rate_that_is_not_positive(String rate) {
        Map<BusinessType, BigDecimal> rates = new EnumMap<>(RATES);
        rates.put(BusinessType.WORKSHOP, new BigDecimal(rate));

        assertThatThrownBy(() -> table(rates)).isInstanceOf(IllegalArgumentException.class);
    }

    @ParameterizedTest
    @CsvSource({
        "0,         1.10,  150.00, 10000.00, 2000000.00, false",
        "500000.00, 0,     150.00, 10000.00, 2000000.00, false",
        "500000.00, -1.10, 150.00, 10000.00, 2000000.00, false",
        "500000.00, 1.10,  0,      10000.00, 2000000.00, false",
        "500000.00, 1.10,  150.00, 0,        2000000.00, false",
        "500000.00, 1.10,  150.00, 10000.00, -1,         false",
        "500000.00, 1.10,  150.00, 10000.01, 10000.00,   false",
        "500000.00, 1.10,  150.00, 10000.00, 10000.00,   true"
    })
    void E03_AC4_checks_the_values(
            String threshold, String factor, String minimum, String min, String max, boolean accepted) {
        Throwable refusal = catchThrowable(() -> table(RATES, threshold, factor, minimum, min, max));

        assertThat(refusal instanceof IllegalArgumentException).isEqualTo(!accepted);
        assertThat(refusal == null).isEqualTo(accepted);
    }
}
