package com.northgate.quoting.domain;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.util.Map;

final class ReviewerIsCreator extends BusinessRuleViolation {

    ReviewerIsCreator() {
        super(
                "REVIEWER_IS_CREATOR",
                ViolationKind.RULE,
                "Another agent must review a quote that you created.",
                null,
                Map.of());
    }
}
