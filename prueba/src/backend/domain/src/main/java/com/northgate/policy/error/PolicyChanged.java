package com.northgate.policy.domain.error;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.util.Map;

public final class PolicyChanged extends BusinessRuleViolation {

    public PolicyChanged() {
        super(
                "POLICY_CHANGED",
                ViolationKind.STALE,
                "The policy has changed since you opened it. Load it again and retry.",
                null,
                Map.of());
    }
}
