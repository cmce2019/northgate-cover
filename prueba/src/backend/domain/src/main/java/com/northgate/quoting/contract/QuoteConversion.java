package com.northgate.quoting.contract;

import java.util.UUID;

/** Turns a quote into a policy. It joins the transaction of the caller, who creates the policy. */
public interface QuoteConversion {

    /**
     * Locks the quote, checks it and marks it as issued.
     *
     * @throws com.northgate.shared.BusinessRuleViolation {@code QUOTE_NOT_FOUND}, {@code QUOTE_ALREADY_ISSUED},
     *     {@code QUOTE_REJECTED}, {@code QUOTE_EXPIRED}, {@code QUOTE_START_DATE_PASSED} or
     *     {@code QUOTE_REVIEW_PENDING}
     */
    ConvertedQuote convert(UUID quoteId, UUID policyId, String policyNumber);
}
