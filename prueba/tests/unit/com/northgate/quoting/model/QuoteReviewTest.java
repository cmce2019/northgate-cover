package com.northgate.quoting.model;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.Agent;
import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.Money;
import com.northgate.shared.ViolationKind;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** The quote starts on 1 February and its last valid day is 22 January. */
class QuoteReviewTest {
    private static final LocalDate TODAY = LocalDate.parse("2026-12-23");
    private static final LocalDate LAST_DAY = LocalDate.parse("2027-01-22");
    private static final LocalDate START = LocalDate.parse("2027-02-01");
    private static final Instant NOW = Instant.parse("2026-12-23T09:15:30.123456Z");
    private static final Agent CREATOR = new Agent("agent-a", "Agent A");
    private static final Agent OTHER = new Agent("agent-b", "Agent A");

    private static Quote quote(boolean needsReview, LocalDate start) {
        var rating = new AppliedRating(
                BigDecimal.ONE, Money.of("500000.00"), BigDecimal.ONE, Money.of("150.00"), false, false);
        var reason = new ReviewReason(ReviewReasonCode.HIGH_RISK_BUSINESS, Money.of("500000.00"));
        return Quote.restore(
                new QuoteId(UUID.randomUUID()),
                new QuoteTerms("Bar P", BusinessType.RESTAURANT, Money.of("600000.00"), start),
                new RatedPremium(Money.of("2244.00"), rating),
                LAST_DAY,
                CREATOR,
                NOW,
                needsReview ? List.of(reason) : List.of(),
                null,
                null);
    }

    private static Quote waiting() {
        return quote(true, START);
    }

    private static void review(Quote quote, ReviewDecision decision, Agent agent, LocalDate today) {
        quote.review(decision, "Seen", agent, NOW, today);
    }

    private static BusinessRuleViolation rejection(Runnable action) {
        return catchThrowableOfType(BusinessRuleViolation.class, action::run);
    }

    private static BusinessRuleViolation reviewRejection(Quote quote, Agent agent, LocalDate today) {
        return rejection(() -> review(quote, ReviewDecision.APPROVED, agent, today));
    }

    @Test
    void R07_AC4_the_creator_is_known_by_the_id_and_cannot_review() {
        Quote quote = waiting();

        BusinessRuleViolation violation = reviewRejection(quote, new Agent("agent-a", "Another name"), TODAY);

        assertThat(violation.code()).isEqualTo("REVIEWER_IS_CREATOR");
        assertThat(violation.kind()).isEqualTo(ViolationKind.RULE);
        assertThat(quote.review()).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({"APPROVED", "REJECTED"})
    void S31_AC2_nobody_reviews_after_the_start_date_and_this_counts_before_the_creator(ReviewDecision decision) {
        Quote quote = quote(true, TODAY);

        for (Agent agent : List.of(OTHER, CREATOR)) {
            BusinessRuleViolation violation = rejection(() -> review(quote, decision, agent, TODAY.plusDays(1)));

            assertThat(violation.code()).isEqualTo("QUOTE_START_DATE_PASSED");
            assertThat(violation.kind()).isEqualTo(ViolationKind.RULE);
            assertThat(violation.params()).isEqualTo(Map.of("startDate", "2026-12-23"));
        }
        assertThat(quote.review()).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({
        "2026-12-28, 2026-12-28",
        "2027-01-21, 2027-01-21",
        "2027-01-22, 2027-01-22",
        "2027-01-23, 2027-01-22",
        "2027-02-01, 2027-01-22"
    })
    void S31_AC3_the_last_day_to_issue_is_the_earlier_of_start_date_and_last_valid_day(
            LocalDate start, LocalDate issueBy) {
        assertThat(quote(false, start).issueBy(TODAY)).contains(issueBy);
        assertThat(quote(true, start).issueBy(TODAY)).contains(issueBy);
    }

    @Test
    void S31_AC4_only_another_agent_can_review_and_only_while_the_quote_waits() {
        Quote waiting = waiting();
        Quote reviewed = waiting();
        review(reviewed, ReviewDecision.APPROVED, OTHER, TODAY);

        assertThat(waiting.canBeReviewedBy(OTHER, LAST_DAY)).isTrue();
        assertThat(waiting.canBeReviewedBy(new Agent("agent-a", "Another name"), TODAY))
                .isFalse();
        assertThat(waiting.canBeReviewedBy(OTHER, LAST_DAY.plusDays(1))).isFalse();
        assertThat(quote(true, TODAY).canBeReviewedBy(OTHER, TODAY.plusDays(1))).isFalse();
        assertThat(reviewed.canBeReviewedBy(OTHER, TODAY)).isFalse();
        assertThat(quote(false, START).canBeReviewedBy(OTHER, TODAY)).isFalse();
    }

    @ParameterizedTest
    @CsvSource({
        "false, NOT_REQUIRED, 2027-01-22, READY",
        "false, NOT_REQUIRED, 2027-01-23, EXPIRED",
        "false, PENDING,      2027-01-22, PENDING_REVIEW",
        "false, PENDING,      2027-01-23, EXPIRED",
        "false, APPROVED,     2027-01-22, READY",
        "false, APPROVED,     2027-01-23, EXPIRED",
        "false, REJECTED,     2027-01-22, REJECTED",
        "false, REJECTED,     2027-01-23, REJECTED",
        "true,  NOT_REQUIRED, 2027-01-23, ISSUED",
        "true,  APPROVED,     2027-01-22, ISSUED"
    })
    void R07_AC6_every_status_on_the_last_valid_day_and_the_next(
            boolean issued, ReviewStatus review, LocalDate today, QuoteStatus status) {
        assertThat(QuoteStatus.of(issued, review, START, LAST_DAY, today)).isEqualTo(status);
    }
}
