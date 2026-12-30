package com.northgate.policy.error;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.util.Map;

public final class InsuredValueUnchanged extends BusinessRuleViolation {

    public InsuredValueUnchanged() {
        super(
                "INSURED_VALUE_UNCHANGED",
                ViolationKind.RULE,
                "The policy already has this insured value on that date.",
                "insuredValue",
                Map.of());
    }
}
