package com.northgate.quoting.response;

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
import com.northgate.quoting.result.QuoteDetails;
import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.Money;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class QuoteResponseTest {

    @Test
    void R01_AC1_a_quote_response_copies_its_review_reasons() {
        var reasons = new ArrayList<QuoteResponse.ReviewReason>();
        var response = new QuoteResponse(
                null, null, null, null, null, null, null, null, null, false, null, null, reasons, null, null);

        reasons.add(new QuoteResponse.ReviewReason("code", "threshold"));

        assertThat(response.reviewReasons()).isEmpty();
        List<QuoteResponse.ReviewReason> copy = response.reviewReasons();
        assertThatThrownBy(copy::clear).isInstanceOf(UnsupportedOperationException.class);
    }

    @Test
    void R07_AC4_a_reviewed_quote_shows_its_reasons_and_review() {
        var rating = new AppliedRating(
                BigDecimal.ONE, Money.of("500000.00"), BigDecimal.ONE, Money.of("150.00"), false, false);
        var now = Instant.parse("2026-12-23T09:15:30.123456Z");
        Quote quote = Quote.restore(
                new QuoteId(UUID.randomUUID()),
                new QuoteTerms("Bar", BusinessType.RESTAURANT, Money.of("600000"), LocalDate.parse("2027-02-01")),
                new RatedPremium(Money.of("2244"), rating),
                LocalDate.parse("2027-01-22"),
                new Agent("agent-a", "Agent A"),
                now,
                List.of(new ReviewReason(ReviewReasonCode.HIGH_RISK_BUSINESS, Money.of("500000"))),
                new Review(ReviewDecision.APPROVED, "Seen", new Agent("agent-b", "Agent B"), now),
                null);

        QuoteResponse response =
                QuoteResponse.of(new QuoteDetails(quote, QuoteStatus.READY, LocalDate.parse("2027-01-22"), true));

        assertThat(response.issueBy()).isEqualTo(LocalDate.parse("2027-01-22"));
        assertThat(response.canReview()).isTrue();

        assertThat(response.reviewReasons())
                .containsExactly(new QuoteResponse.ReviewReason("HIGH_RISK_BUSINESS", "500000.00"));
        assertThat(response.review())
                .isEqualTo(new QuoteResponse.ReviewResponse(
                        ReviewDecision.APPROVED, "Seen", new QuoteResponse.AgentResponse("agent-b", "Agent B"), now));
    }
}
