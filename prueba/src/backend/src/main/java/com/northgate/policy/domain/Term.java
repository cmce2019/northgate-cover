package com.northgate.policy.domain;

import java.time.LocalDate;
import java.time.temporal.ChronoUnit;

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
}
