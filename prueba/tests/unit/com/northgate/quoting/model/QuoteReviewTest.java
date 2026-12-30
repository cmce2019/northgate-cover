package com.northgate.quoting.model;

import com.northgate.shared.Agent;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.RatedPremium;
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

    private static BusinessRuleViolation issueRejection(Quote quote, LocalDate today) {
        return rejection(() -> quote.convert(UUID.randomUUID(), "NC-000001", today));
    }

    @ParameterizedTest
    @CsvSource({"APPROVED, READY", "REJECTED, REJECTED"})
    void R07_AC4_another_agent_decides_also_with_the_same_name(ReviewDecision decision, QuoteStatus status) {
        Quote quote = waiting();

        review(quote, decision, OTHER, LAST_DAY);

        assertThat(quote.review()).contains(new Review(decision, "Seen", OTHER, NOW));
        assertThat(quote.status(LAST_DAY)).isEqualTo(status);
    }

    @Test
    void R07_AC4_the_creator_is_known_by_the_id_and_cannot_review() {
        Quote quote = waiting();

        BusinessRuleViolation violation = reviewRejection(quote, new Agent("agent-a", "Another name"), TODAY);

        assertThat(violation.code()).isEqualTo("REVIEWER_IS_CREATOR");
        assertThat(violation.kind()).isEqualTo(ViolationKind.RULE);
        assertThat(quote.review()).isEmpty();
    }

    @Test
    void R07_AC5_an_issued_quote_counts_before_every_other_check() {
        Quote reviewed = waiting();
        review(reviewed, ReviewDecision.APPROVED, OTHER, TODAY);
        reviewed.convert(UUID.randomUUID(), "NC-000001", TODAY);
        Quote ready = quote(false, START);
        ready.convert(UUID.randomUUID(), "NC-000002", TODAY);

        for (Quote quote : List.of(reviewed, ready)) {
            assertThat(reviewRejection(quote, CREATOR, LAST_DAY.plusDays(1)).code())
                    .isEqualTo("QUOTE_ALREADY_ISSUED");
        }
    }

    @Test
    void R07_AC5_a_reviewed_quote_counts_before_an_expired_one_and_the_creator() {
        Quote quote = waiting();
        review(quote, ReviewDecision.REJECTED, OTHER, TODAY);

        BusinessRuleViolation violation = reviewRejection(quote, CREATOR, LAST_DAY.plusDays(1));

        assertThat(violation.code()).isEqualTo("QUOTE_ALREADY_REVIEWED");
        assertThat(violation.kind()).isEqualTo(ViolationKind.CONFLICT);
        assertThat(quote.review().orElseThrow().decision()).isEqualTo(ReviewDecision.REJECTED);
    }

    @Test
    void R07_AC5_a_quote_without_reasons_counts_before_expiry_and_creator() {
        BusinessRuleViolation violation = reviewRejection(quote(false, START), CREATOR, LAST_DAY.plusDays(1));

        assertThat(violation.code()).isEqualTo("REVIEW_NOT_REQUIRED");
        assertThat(violation.kind()).isEqualTo(ViolationKind.RULE);
    }

    @Test
    void R07_AC6_an_expired_quote_is_not_reviewed_and_this_counts_before_the_creator() {
        BusinessRuleViolation violation = reviewRejection(waiting(), CREATOR, LAST_DAY.plusDays(1));

        assertThat(violation.code()).isEqualTo("QUOTE_EXPIRED");
        assertThat(violation.params()).isEqualTo(Map.of("validUntil", "2027-01-22"));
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

    @Test
    void S31_AC2_the_start_date_itself_is_in_time_for_a_review() {
        Quote quote = quote(true, TODAY);

        review(quote, ReviewDecision.APPROVED, OTHER, TODAY);

        assertThat(quote.review()).isPresent();
    }

    @Test
    void S31_AC2_an_expired_quote_is_expired_even_if_its_start_date_passed() {
        assertThat(reviewRejection(quote(true, TODAY), OTHER, LAST_DAY.plusDays(1))
                        .code())
                .isEqualTo("QUOTE_EXPIRED");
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
    void S31_AC3_only_a_ready_or_waiting_quote_has_a_last_day_to_issue() {
        Quote rejected = waiting();
        review(rejected, ReviewDecision.REJECTED, OTHER, TODAY);
        Quote issued = quote(false, START);
        issued.convert(UUID.randomUUID(), "NC-000001", TODAY);

        assertThat(waiting().issueBy(LAST_DAY)).contains(LAST_DAY);
        assertThat(waiting().issueBy(LAST_DAY.plusDays(1))).isEmpty();
        assertThat(quote(true, TODAY).issueBy(TODAY.plusDays(1))).isEmpty();
        assertThat(rejected.issueBy(TODAY)).isEmpty();
        assertThat(issued.issueBy(TODAY)).isEmpty();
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

    @Test
    void R07_AC3_waiting_for_review_counts_after_expiry_and_start_date() {
        Quote quote = quote(true, TODAY);

        assertThat(issueRejection(quote, TODAY).code()).isEqualTo("QUOTE_REVIEW_PENDING");
        assertThat(issueRejection(quote, TODAY).kind()).isEqualTo(ViolationKind.RULE);
        assertThat(issueRejection(quote, TODAY.plusDays(1)).code()).isEqualTo("QUOTE_START_DATE_PASSED");
        assertThat(issueRejection(quote, LAST_DAY.plusDays(1)).code()).isEqualTo("QUOTE_EXPIRED");
        assertThat(quote.policy()).isEmpty();
    }

    @Test
    void R07_AC3_a_rejected_quote_counts_before_expiry_and_start_date() {
        Quote quote = quote(true, TODAY);
        review(quote, ReviewDecision.REJECTED, OTHER, TODAY);

        BusinessRuleViolation violation = issueRejection(quote, LAST_DAY.plusDays(1));

        assertThat(violation.code()).isEqualTo("QUOTE_REJECTED");
        assertThat(violation.kind()).isEqualTo(ViolationKind.RULE);
        assertThat(quote.policy()).isEmpty();
    }

    @Test
    void R07_AC3_an_approved_quote_is_issued_on_its_last_valid_day_and_is_then_issued() {
        Quote quote = waiting();
        review(quote, ReviewDecision.APPROVED, OTHER, LAST_DAY);

        quote.convert(UUID.randomUUID(), "NC-000001", LAST_DAY);

        assertThat(quote.status(LAST_DAY.plusDays(100))).isEqualTo(QuoteStatus.ISSUED);
        assertThat(issueRejection(quote, TODAY).code()).isEqualTo("QUOTE_ALREADY_ISSUED");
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

    @ParameterizedTest
    @CsvSource({
        "false, NOT_REQUIRED, 2026-12-24, READY",
        "false, NOT_REQUIRED, 2026-12-25, START_DATE_PASSED",
        "false, PENDING,      2026-12-24, PENDING_REVIEW",
        "false, PENDING,      2026-12-25, START_DATE_PASSED",
        "false, APPROVED,     2026-12-25, START_DATE_PASSED",
        "false, REJECTED,     2026-12-25, REJECTED",
        "false, PENDING,      2027-01-23, EXPIRED",
        "true,  APPROVED,     2026-12-25, ISSUED"
    })
    void S31_AC1_the_status_of_a_quote_that_starts_on_24_december(
            boolean issued, ReviewStatus review, LocalDate today, QuoteStatus status) {
        var start = LocalDate.parse("2026-12-24");

        assertThat(QuoteStatus.of(issued, review, start, LAST_DAY, today)).isEqualTo(status);
    }
}
