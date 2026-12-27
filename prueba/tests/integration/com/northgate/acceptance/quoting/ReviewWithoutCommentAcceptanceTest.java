package com.northgate.acceptance.quoting;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.northgate.quoting.model.Agent;
import com.northgate.quoting.model.Quote;
import com.northgate.quoting.model.QuoteId;
import com.northgate.quoting.model.QuoteStatus;
import com.northgate.quoting.model.QuoteTerms;
import com.northgate.quoting.model.Review;
import com.northgate.quoting.model.ReviewDecision;
import com.northgate.quoting.model.ReviewReason;
import com.northgate.quoting.model.ReviewReasonCode;
import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.Money;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;

/** The rule of the domain, called without the API: the API refuses such a text before, so no request can show whether the domain has it. */
class ReviewWithoutCommentAcceptanceTest {

    private static final LocalDate TODAY = LocalDate.parse("2026-12-23");
    private static final Instant NOW = Instant.parse("2026-12-23T09:15:30Z");

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "  "})
    void S40_AC1_the_domain_reviews_no_quote_without_a_comment(String comment) {
        var creator = new Agent("agent-a", "Alba Marsh");
        var reviewer = new Agent("agent-b", "Bruno Field");
        Quote quote = Quote.restore(new QuoteId(UUID.randomUUID()),
                new QuoteTerms("Bar P", BusinessType.RESTAURANT, Money.of("600000.00"), LocalDate.parse("2027-01-01")),
                new RatedPremium(Money.of("2244.00"), new AppliedRating(new BigDecimal("3.40"), Money.of("500000.00"), new BigDecimal("1.10"),
                        Money.of("150.00"), true, false)), LocalDate.parse("2027-01-22"), creator, NOW,
                List.of(new ReviewReason(ReviewReasonCode.HIGH_RISK_BUSINESS, Money.of("500000.00"))), null, null);

        assertThatThrownBy(() -> quote.review(ReviewDecision.APPROVED, comment, reviewer, NOW, TODAY))
                .isInstanceOf(IllegalArgumentException.class);

        assertThat(quote.review()).isEmpty();
        assertThat(quote.status(TODAY)).isEqualTo(QuoteStatus.PENDING_REVIEW);

        quote.review(ReviewDecision.APPROVED, "Seen on site", reviewer, NOW, TODAY);
        assertThat(quote.review()).contains(new Review(ReviewDecision.APPROVED, "Seen on site", reviewer, NOW));
        assertThat(quote.status(TODAY)).isEqualTo(QuoteStatus.READY);
    }
}
