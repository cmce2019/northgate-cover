package com.northgate.quoting.model;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class QuotingRulesTest {

    @ParameterizedTest
    @CsvSource({"0, 1, true", "60, 30, true", "-1, 30, false", "60, 0, false"})
    void R01_AC7_checks_both_values(int daysAhead, int validity, boolean accepted) {
        Throwable refusal = catchThrowable(() -> new QuotingRules(daysAhead, validity));

        assertThat(refusal instanceof IllegalArgumentException).isEqualTo(!accepted);
        assertThat(refusal == null).isEqualTo(accepted);
    }
}
