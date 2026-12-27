package com.northgate.quoting.infrastructure.configuration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.northgate.quoting.domain.model.QuotingRules;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class QuotingPropertiesTest {

    @Test
    void R01_AC1_reads_the_validity_and_the_days_ahead() {
        assertThat(new QuotingProperties("30", "0").toRules()).isEqualTo(new QuotingRules(0, 30));
    }

    @ParameterizedTest
    @CsvSource(
            nullValues = "null",
            value = {
                "null, 60, validity-days",
                "0,    60, validity-days",
                "abc,  60, validity-days",
                "30, null, max-start-days-ahead",
                "30,   -1, max-start-days-ahead",
                "30,   '', max-start-days-ahead"
            })
    void R01_AC7_names_the_property_that_is_missing_or_wrong(String validity, String ahead, String property) {
        assertThatThrownBy(() -> new QuotingProperties(validity, ahead).toRules())
                .hasMessageContaining("northgate.quoting." + property);
    }
}
