package com.northgate.quoting.result;

import com.northgate.quoting.model.Agent;
import com.northgate.quoting.model.Quote;
import com.northgate.quoting.model.QuoteStatus;
import java.time.LocalDate;

/**
 * A quote and what holds for it today and for the current agent, so that the web layer needs no clock.
 *
 * @param issueBy {@code null} when the quote can no longer become a policy
 */
public record QuoteDetails(Quote quote, QuoteStatus status, LocalDate issueBy, boolean canReview) {

    public static QuoteDetails of(Quote quote, Agent agent, LocalDate today) {
        return new QuoteDetails(
                quote, quote.status(today), quote.issueBy(today).orElse(null), quote.canBeReviewedBy(agent, today));
    }
}
