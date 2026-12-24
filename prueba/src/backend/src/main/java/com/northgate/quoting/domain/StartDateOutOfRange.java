package com.northgate.quoting.domain;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.time.LocalDate;
import java.util.Map;

final class StartDateOutOfRange extends BusinessRuleViolation {

    StartDateOutOfRange(LocalDate min, LocalDate max) {
        super(
                "START_DATE_OUT_OF_RANGE",
                ViolationKind.RULE,
                "The start date must be from " + min + " to " + max + ".",
                "startDate",
                Map.of("min", min.toString(), "max", max.toString()));
    }
}
