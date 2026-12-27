package com.northgate.quoting.domain.error;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.time.LocalDate;
import java.util.Map;

public final class QuoteExpired extends BusinessRuleViolation {

    public QuoteExpired(LocalDate validUntil) {
        super(
                "QUOTE_EXPIRED",
                ViolationKind.RULE,
                "This quote has expired.",
                null,
                Map.of("validUntil", validUntil.toString()));
    }
}
