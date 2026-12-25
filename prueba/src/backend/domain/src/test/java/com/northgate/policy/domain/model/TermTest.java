package com.northgate.policy.domain.model;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.northgate.shared.Money;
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
    @CsvSource({"2026-12-22, false", "2026-12-23, true", "2027-12-22, true", "2027-12-23, false"})
    void R02_AC6_a_term_contains_its_first_and_last_day(LocalDate date, boolean contained) {
        assertThat(Term.startingOn(LocalDate.parse("2026-12-23")).contains(date))
                .isEqualTo(contained);
    }

    @ParameterizedTest
    @CsvSource({
        "2026-12-23, 2026-12-23, 365",
        "2026-12-23, 2027-06-24, 182",
        "2026-12-23, 2027-12-22, 1",
        "2027-03-01, 2027-03-01, 366",
        "2027-03-01, 2028-02-29, 1"
    })
    void R03_AC2_the_days_left_count_both_ends(LocalDate start, LocalDate date, long days) {
        assertThat(Term.startingOn(start).daysRemainingFrom(date)).isEqualTo(days);
    }

    @ParameterizedTest
    @CsvSource({
        "2026-12-23, 756.00, 2026-12-23, 756.00",
        "2026-12-23, 756.00, 2027-06-24, 376.96",
        "2026-12-23, -756.00, 2027-06-24, -376.96",
        "2026-12-23, 756.00, 2027-12-22, 2.07",
        "2026-12-23, 850.01, 2026-12-24, 847.68",
        "2027-03-01, 756.00, 2027-03-01, 756.00",
        "2027-03-01, 756.00, 2028-02-29, 2.07",
        // 1.83 x 1 / 366 is exactly half a cent.
        "2027-03-01, 1.83, 2028-02-29, 0.01",
        "2027-03-01, -1.83, 2028-02-29, -0.01"
    })
    void R03_AC2_a_proportional_amount_multiplies_first_and_rounds_half_up(
            LocalDate start, String annual, LocalDate from, String amount) {
        assertThat(Term.startingOn(start).proRata(Money.of(annual), from)).isEqualTo(Money.of(amount));
    }

    @ParameterizedTest
    @CsvSource({"2026-12-23, 2026-12-22", "2026-12-23, 2027-12-23", "2027-03-01, 2027-02-28", "2027-03-01, 2028-03-01"})
    void R03_AC3_there_are_no_days_left_outside_the_term(LocalDate start, LocalDate date) {
        Term term = Term.startingOn(start);

        assertThatThrownBy(() -> term.daysRemainingFrom(date)).isInstanceOf(IllegalArgumentException.class);
        assertThatThrownBy(() -> term.proRata(Money.of("1.00"), date)).isInstanceOf(IllegalArgumentException.class);
    }

    @ParameterizedTest
    @CsvSource({"2027-06-06, 2027-06-05", "2026-12-24, 2026-12-23", "2026-12-23,"})
    void S23_AC2_the_last_day_with_cover_is_the_day_before_and_none_from_the_start(LocalDate date, LocalDate last) {
        assertThat(Term.startingOn(LocalDate.parse("2026-12-23")).lastDayWithCoverIfCancelledFrom(date))
                .isEqualTo(Optional.ofNullable(last));
    }
}
