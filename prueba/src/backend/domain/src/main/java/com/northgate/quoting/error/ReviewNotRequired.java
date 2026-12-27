package com.northgate.quoting.domain.error;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.util.Map;

public final class ReviewNotRequired extends BusinessRuleViolation {

    public ReviewNotRequired() {
        super("REVIEW_NOT_REQUIRED", ViolationKind.RULE, "This quote does not need a review.", null, Map.of());
    }
}
