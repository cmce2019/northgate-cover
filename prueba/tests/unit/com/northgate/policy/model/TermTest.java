package com.northgate.policy.model;

import static org.assertj.core.api.Assertions.assertThat;

import java.time.LocalDate;
import java.util.Optional;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class TermTest {
    @ParameterizedTest
    @CsvSource({
        "2026-12-23, 2027-12-22, 365",
        "2027-03-01, 2028-02-29, 366",
        "2027-01-01, 2027-12-31, 365",
        "2028-02-29, 2029-02-27, 365"
    })
    void R02_AC6_a_term_ends_one_day_before_the_same_date_of_the_next_year(LocalDate start, LocalDate end, long days) {
        Term term = Term.startingOn(start);

        assertThat(term).isEqualTo(new Term(start, end));
        assertThat(term.days()).isEqualTo(days);
    }

    @ParameterizedTest
    @CsvSource({"2027-06-06, 2027-06-05", "2026-12-24, 2026-12-23", "2026-12-23,"})
    void S23_AC2_the_last_day_with_cover_is_the_day_before_and_none_from_the_start(LocalDate date, LocalDate last) {
        assertThat(Term.startingOn(LocalDate.parse("2026-12-23")).lastDayWithCoverIfCancelledFrom(date))
                .isEqualTo(Optional.ofNullable(last));
    }
}
