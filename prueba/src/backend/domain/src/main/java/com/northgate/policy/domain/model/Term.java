package com.northgate.policy.domain.model;

import com.northgate.shared.Money;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.Optional;

/** The days that a policy covers. Both ends are covered. */
public record Term(LocalDate start, LocalDate end) {

    /** One year. From 29 February it ends on 27 February (A5). */
    public static Term startingOn(LocalDate start) {
        return new Term(start, start.plusYears(1).minusDays(1));
    }

    public long days() {
        return ChronoUnit.DAYS.between(start, end) + 1;
    }

    public boolean contains(LocalDate date) {
        return !date.isBefore(start) && !date.isAfter(end);
    }

    /** Both ends count: all the days on the first day, 1 on the last. */
    public long daysRemainingFrom(LocalDate date) {
        if (!contains(date)) {
            throw new IllegalArgumentException(date + " is outside the term from " + start + " to " + end);
        }
        return ChronoUnit.DAYS.between(date, end) + 1;
    }

    /** The day before a cancellation from the date. None from the start: the policy then never gives cover. */
    public Optional<LocalDate> lastDayWithCoverIfCancelledFrom(LocalDate date) {
        return date.isAfter(start) ? Optional.of(date.minusDays(1)) : Optional.empty();
    }

    /** The part of an annual amount for the days left. It multiplies first and divides once, so it rounds once. */
    public Money proRata(Money annual, LocalDate from) {
        BigDecimal forEveryDay = annual.amount().multiply(BigDecimal.valueOf(daysRemainingFrom(from)));
        return new Money(forEveryDay.divide(BigDecimal.valueOf(days()), 2, RoundingMode.HALF_UP));
    }
}
