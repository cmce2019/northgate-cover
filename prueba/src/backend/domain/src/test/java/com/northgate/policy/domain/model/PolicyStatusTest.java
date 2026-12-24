package com.northgate.policy.domain.model;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class PolicyStatusTest {

    private static final LocalDate TERM_END = LocalDate.parse("2027-12-22");

    @ParameterizedTest
    @CsvSource({
        ",           2026-12-23, ACTIVE",
        ",           2027-12-22, ACTIVE",
        ",           2027-12-23, EXPIRED",
        "2027-06-06, 2026-12-23, CANCELLED",
        "2027-06-06, 2027-12-23, CANCELLED"
    })
    void R06_AC2_status_comes_from_the_cancellation_and_the_last_day_of_the_term(
            LocalDate cancelledFrom, LocalDate today, PolicyStatus expected) {
        assertThat(PolicyStatus.of(cancelledFrom, TERM_END, today)).isEqualTo(expected);
    }
}
