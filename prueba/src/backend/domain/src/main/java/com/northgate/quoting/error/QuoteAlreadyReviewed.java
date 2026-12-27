package com.northgate.quoting.domain.error;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.util.Map;

public final class QuoteAlreadyReviewed extends BusinessRuleViolation {

    public QuoteAlreadyReviewed() {
        super(
                "QUOTE_ALREADY_REVIEWED",
                ViolationKind.CONFLICT,
                "This quote has already been reviewed.",
                null,
                Map.of());
    }
}
