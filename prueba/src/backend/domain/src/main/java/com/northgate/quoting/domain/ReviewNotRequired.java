package com.northgate.quoting.domain;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.util.Map;

final class ReviewNotRequired extends BusinessRuleViolation {

    ReviewNotRequired() {
        super("REVIEW_NOT_REQUIRED", ViolationKind.RULE, "This quote does not need a review.", null, Map.of());
    }
}
