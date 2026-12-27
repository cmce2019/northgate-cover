package com.northgate.policy.domain.error;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.util.Map;

public final class PolicyExpired extends BusinessRuleViolation {

    public PolicyExpired() {
        super("POLICY_EXPIRED", ViolationKind.RULE, "This policy has expired.", null, Map.of());
    }
}
