package com.northgate.quoting.domain;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.util.Map;

final class QuoteAlreadyReviewed extends BusinessRuleViolation {

    QuoteAlreadyReviewed() {
        super(
                "QUOTE_ALREADY_REVIEWED",
                ViolationKind.CONFLICT,
                "This quote has already been reviewed.",
                null,
                Map.of());
    }
}
