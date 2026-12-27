package com.northgate.policy.domain.error;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.time.LocalDate;
import java.util.Map;

public final class EffectiveDateOutOfRange extends BusinessRuleViolation {

    public EffectiveDateOutOfRange(LocalDate min, LocalDate max) {
        super(
                "EFFECTIVE_DATE_OUT_OF_RANGE",
                ViolationKind.RULE,
                "The effective date must be from " + min + " to " + max + ".",
                "effectiveDate",
                Map.of("min", min.toString(), "max", max.toString()));
    }
}
