package com.northgate.quoting.domain;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.util.Map;

final class QuoteRejected extends BusinessRuleViolation {

    QuoteRejected() {
        super("QUOTE_REJECTED", ViolationKind.RULE, "This quote was rejected in review.", null, Map.of());
    }
}
