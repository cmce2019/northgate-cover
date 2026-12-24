package com.northgate.policy.domain;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.util.Map;

public final class PolicyCancelled extends BusinessRuleViolation {

    public PolicyCancelled() {
        super("POLICY_CANCELLED", ViolationKind.RULE, "This policy is cancelled.", null, Map.of());
    }
}
