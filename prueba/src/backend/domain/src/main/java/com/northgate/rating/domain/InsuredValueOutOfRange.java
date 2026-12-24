package com.northgate.rating.domain;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.Money;
import com.northgate.shared.ViolationKind;
import java.util.Map;

final class InsuredValueOutOfRange extends BusinessRuleViolation {

    InsuredValueOutOfRange(Money min, Money max) {
        super(
                "INSURED_VALUE_OUT_OF_RANGE",
                ViolationKind.RULE,
                "The insured value must be from " + min + " to " + max + ".",
                "insuredValue",
                Map.of("min", min.toString(), "max", max.toString()));
    }
}
