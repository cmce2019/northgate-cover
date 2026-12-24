package com.northgate.quoting.domain.error;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.util.Map;

public final class QuoteRejected extends BusinessRuleViolation {

    public QuoteRejected() {
        super("QUOTE_REJECTED", ViolationKind.RULE, "This quote was rejected in review.", null, Map.of());
    }
}
