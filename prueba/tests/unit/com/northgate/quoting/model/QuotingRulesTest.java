package com.northgate.quoting.domain.model;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatIllegalArgumentException;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class QuotingRulesTest {

    @ParameterizedTest
    @CsvSource({"0, 1", "60, 30"})
    void R01_AC7_accepts_the_smallest_and_the_delivered_values(int daysAhead, int validity) {
        assertThatCode(() -> new QuotingRules(daysAhead, validity)).doesNotThrowAnyException();
    }

    @ParameterizedTest
    @CsvSource({"-1, 30", "60, 0"})
    void R01_AC7_rejects_a_start_in_the_past_or_no_day_of_validity(int daysAhead, int validity) {
        assertThatIllegalArgumentException().isThrownBy(() -> new QuotingRules(daysAhead, validity));
    }
}
