package com.northgate.quoting.domain.error;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.util.Map;

public final class QuoteNotFound extends BusinessRuleViolation {

    public QuoteNotFound() {
        super("QUOTE_NOT_FOUND", ViolationKind.NOT_FOUND, "This quote does not exist.", null, Map.of());
    }
}
