package com.northgate.policy.domain.error;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.util.Map;

public final class InsuredValueUnchanged extends BusinessRuleViolation {

    public InsuredValueUnchanged() {
        super(
                "INSURED_VALUE_UNCHANGED",
                ViolationKind.RULE,
                "The new insured value is the same as the current one.",
                "insuredValue",
                Map.of());
    }
}
