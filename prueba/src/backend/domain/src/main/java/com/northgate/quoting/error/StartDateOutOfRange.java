package com.northgate.quoting.domain.error;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.time.LocalDate;
import java.util.Map;

public final class StartDateOutOfRange extends BusinessRuleViolation {

    public StartDateOutOfRange(LocalDate min, LocalDate max) {
        super(
                "START_DATE_OUT_OF_RANGE",
                ViolationKind.RULE,
                "The start date must be from " + min + " to " + max + ".",
                "startDate",
                Map.of("min", min.toString(), "max", max.toString()));
    }
}
