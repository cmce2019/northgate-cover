package com.northgate.policy.domain.error;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.util.Map;

public final class PolicyNotFound extends BusinessRuleViolation {

    public PolicyNotFound() {
        super("POLICY_NOT_FOUND", ViolationKind.NOT_FOUND, "This policy does not exist.", null, Map.of());
    }
}
