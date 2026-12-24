package com.northgate.quoting.domain;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.util.Map;

public final class QuoteAlreadyIssued extends BusinessRuleViolation {

    public QuoteAlreadyIssued() {
        super("QUOTE_ALREADY_ISSUED", ViolationKind.CONFLICT, "This quote already has a policy.", null, Map.of());
    }
}
