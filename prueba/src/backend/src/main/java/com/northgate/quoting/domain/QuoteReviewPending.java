package com.northgate.quoting.domain;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.util.Map;

final class QuoteReviewPending extends BusinessRuleViolation {

    QuoteReviewPending() {
        super(
                "QUOTE_REVIEW_PENDING",
                ViolationKind.RULE,
                "This quote is waiting for review by another agent.",
                null,
                Map.of());
    }
}
