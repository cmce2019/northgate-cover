package com.northgate.policy.application;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.util.Map;

public final class IdempotencyKeyReused extends BusinessRuleViolation {

    public IdempotencyKeyReused() {
        super(
                "IDEMPOTENCY_KEY_REUSED",
                ViolationKind.RULE,
                "This key was already used for another request.",
                null,
                Map.of());
    }
}
