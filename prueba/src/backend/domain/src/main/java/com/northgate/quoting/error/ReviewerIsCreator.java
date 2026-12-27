package com.northgate.quoting.domain.error;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.util.Map;

public final class ReviewerIsCreator extends BusinessRuleViolation {

    public ReviewerIsCreator() {
        super(
                "REVIEWER_IS_CREATOR",
                ViolationKind.RULE,
                "Another agent must review a quote that you created.",
                null,
                Map.of());
    }
}
