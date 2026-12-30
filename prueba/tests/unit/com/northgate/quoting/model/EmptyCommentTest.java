package com.northgate.quoting.model;

import com.northgate.shared.Agent;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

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

/** A review says why. */
class EmptyCommentTest {

    private static final LocalDate TODAY = LocalDate.parse("2026-12-23");
    private static final Instant NOW = Instant.parse("2026-12-23T09:15:30Z");
    private static final Agent CREATOR = new Agent("agent-a", "Agent A");
    private static final Agent REVIEWER = new Agent("agent-b", "Agent B");

    private static Quote quote(Review review) {
        var rating = new AppliedRating(
                BigDecimal.ONE, Money.of("500000.00"), BigDecimal.ONE, Money.of("150.00"), false, false);
        return Quote.restore(
                new QuoteId(UUID.randomUUID()),
                new QuoteTerms("Bar P", BusinessType.RESTAURANT, Money.of("600000.00"), TODAY.plusDays(9)),
                new RatedPremium(Money.of("2244.00"), rating),
                TODAY.plusDays(30),
                CREATOR,
                NOW,
                List.of(new ReviewReason(ReviewReasonCode.HIGH_RISK_BUSINESS, Money.of("500000.00"))),
                review,
                null);
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "  "})
    void S40_AC1_a_review_without_a_comment_leaves_the_quote_waiting(String comment) {
        Quote quote = quote(null);

        assertThatThrownBy(() -> quote.review(ReviewDecision.APPROVED, comment, REVIEWER, NOW, TODAY))
                .isInstanceOf(IllegalArgumentException.class);

        assertThat(quote.review()).isEmpty();
        assertThat(quote.status(TODAY)).isEqualTo(QuoteStatus.PENDING_REVIEW);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "  "})
    void S40_AC1_a_stored_review_with_an_empty_comment_is_read(String comment) {
        var review = new Review(ReviewDecision.APPROVED, comment, REVIEWER, NOW);

        assertThat(quote(review).review()).contains(review);
    }
}
