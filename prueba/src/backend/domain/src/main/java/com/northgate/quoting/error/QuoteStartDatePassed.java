package com.northgate.quoting.domain.error;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.time.LocalDate;
import java.util.Map;

public final class QuoteStartDatePassed extends BusinessRuleViolation {

    public QuoteStartDatePassed(LocalDate startDate) {
        super(
                "QUOTE_START_DATE_PASSED",
                ViolationKind.RULE,
                "The start date of this quote has passed.",
                null,
                Map.of("startDate", startDate.toString()));
    }
}
