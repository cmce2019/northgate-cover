package com.northgate.quoting.domain.error;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.util.Map;

public final class QuoteReviewPending extends BusinessRuleViolation {

    public QuoteReviewPending() {
        super(
                "QUOTE_REVIEW_PENDING",
                ViolationKind.RULE,
                "This quote is waiting for review by another agent.",
                null,
                Map.of());
    }
}
