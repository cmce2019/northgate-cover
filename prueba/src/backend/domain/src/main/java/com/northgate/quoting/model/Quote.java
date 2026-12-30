package com.northgate.quoting.model;

import com.northgate.quoting.error.QuoteAlreadyIssued;
import com.northgate.quoting.error.QuoteAlreadyReviewed;
import com.northgate.quoting.error.QuoteExpired;
import com.northgate.quoting.error.QuoteRejected;
import com.northgate.quoting.error.QuoteReviewPending;
import com.northgate.quoting.error.QuoteStartDatePassed;
import com.northgate.quoting.error.ReviewNotRequired;
import com.northgate.quoting.error.ReviewerIsCreator;
import com.northgate.quoting.error.StartDateOutOfRange;
import com.northgate.quoting.review.ReviewRule;
import com.northgate.rating.contract.PremiumRating;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.Agent;
import com.northgate.shared.Explanation;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;

/** An offer. Its premium and last valid day are fixed when it is created. It becomes at most one policy. */
public final class Quote {

    private final QuoteId id;
    private final QuoteTerms request;
    private final RatedPremium premium;
    private final LocalDate validUntil;
    private final Agent createdBy;
    private final Instant createdAt;
    private final List<ReviewReason> reviewReasons;
    private Review review;
    private IssuedPolicy policy;

    private Quote(
            QuoteId id,
            QuoteTerms request,
            RatedPremium premium,
            LocalDate validUntil,
            Agent createdBy,
            Instant createdAt,
            List<ReviewReason> reviewReasons) {
        this.id = id;
        this.request = request;
        this.premium = premium;
        this.validUntil = validUntil;
        this.createdBy = createdBy;
        this.createdAt = createdAt;
        this.reviewReasons = List.copyOf(reviewReasons);
    }

    /**
     * @throws com.northgate.shared.BusinessRuleViolation {@code START_DATE_OUT_OF_RANGE}, or what the rating rejects
     */
    public static Quote create(
            QuoteId id,
            QuoteTerms request,
            Agent creator,
            Instant now,
            LocalDate today,
            QuotingRules rules,
            ReviewRule reviewRule,
            PremiumRating rating) {
        LocalDate latestStart = today.plusDays(rules.maxStartDaysAhead());
        if (request.startDate().isBefore(today) || request.startDate().isAfter(latestStart)) {
            throw new StartDateOutOfRange(today, latestStart);
        }
        RatedPremium premium = rating.rate(request.businessType(), request.insuredValue());
        // The quote keeps what the rule says today and never asks it again (A26).
        List<ReviewReason> reasons = reviewRule.reasons(request.businessType(), request.insuredValue());
        return new Quote(id, request, premium, today.plusDays(rules.validityDays()), creator, now, reasons);
    }

    /**
     * A stored quote. Nothing is checked or calculated again.
     *
     * @param review {@code null} when nobody reviewed the quote
     * @param policy {@code null} when the quote was not issued
     */
    public static Quote restore(
            QuoteId id,
            QuoteTerms request,
            RatedPremium premium,
            LocalDate validUntil,
            Agent createdBy,
            Instant createdAt,
            List<ReviewReason> reviewReasons,
            Review review,
            IssuedPolicy policy) {
        Quote quote = new Quote(id, request, premium, validUntil, createdBy, createdAt, reviewReasons);
        quote.review = review;
        quote.policy = policy;
        return quote;
    }

    /**
     * Decides about a quote that needs review.
     *
     * @throws com.northgate.shared.BusinessRuleViolation {@code QUOTE_ALREADY_ISSUED}, {@code QUOTE_ALREADY_REVIEWED},
     *     {@code REVIEW_NOT_REQUIRED}, {@code QUOTE_EXPIRED}, {@code QUOTE_START_DATE_PASSED} or
     *     {@code REVIEWER_IS_CREATOR}, checked in this order
     */
    public void review(ReviewDecision decision, String comment, Agent reviewer, Instant now, LocalDate today) {
        Explanation.require(comment);
        if (policy != null) {
            throw new QuoteAlreadyIssued();
        }
        if (review != null) {
            throw new QuoteAlreadyReviewed();
        }
        if (reviewReasons.isEmpty()) {
            throw new ReviewNotRequired();
        }
        if (today.isAfter(validUntil)) {
            throw new QuoteExpired(validUntil);
        }
        if (today.isAfter(request.startDate())) {
            throw new QuoteStartDatePassed(request.startDate());
        }
        if (isCreator(reviewer)) {
            throw new ReviewerIsCreator();
        }
        review = new Review(decision, comment, reviewer, now);
    }

    /**
     * Turns the quote into the policy with this ID and number.
     *
     * @throws com.northgate.shared.BusinessRuleViolation {@code QUOTE_ALREADY_ISSUED}, {@code QUOTE_REJECTED},
     *     {@code QUOTE_EXPIRED}, {@code QUOTE_START_DATE_PASSED} or {@code QUOTE_REVIEW_PENDING}, checked in this order
     */
    public void convert(UUID policyId, String policyNumber, LocalDate today) {
        if (policy != null) {
            throw new QuoteAlreadyIssued();
        }
        if (reviewStatus() == ReviewStatus.REJECTED) {
            throw new QuoteRejected();
        }
        if (today.isAfter(validUntil)) {
            throw new QuoteExpired(validUntil);
        }
        if (today.isAfter(request.startDate())) {
            throw new QuoteStartDatePassed(request.startDate());
        }
        if (reviewStatus() == ReviewStatus.PENDING) {
            throw new QuoteReviewPending();
        }
        policy = new IssuedPolicy(policyId, policyNumber);
    }

    public QuoteStatus status(LocalDate today) {
        return QuoteStatus.of(policy != null, reviewStatus(), request.startDate(), validUntil, today);
    }

    /** The last day on which the quote can become a policy. Empty when it no longer can. */
    public Optional<LocalDate> issueBy(LocalDate today) {
        QuoteStatus status = status(today);
        if (status != QuoteStatus.READY && status != QuoteStatus.PENDING_REVIEW) {
            return Optional.empty();
        }
        return Optional.of(request.startDate().isBefore(validUntil) ? request.startDate() : validUntil);
    }

    /** Whether {@link #review} accepts this agent on this day. */
    public boolean canBeReviewedBy(Agent agent, LocalDate today) {
        return status(today) == QuoteStatus.PENDING_REVIEW && !isCreator(agent);
    }

    /** By ID: two agents can have the same name, and a name can change. */
    private boolean isCreator(Agent agent) {
        return agent.id().equals(createdBy.id());
    }

    /** Empty when the quote needs no review. */
    public List<ReviewReason> reviewReasons() {
        return List.copyOf(reviewReasons);
    }

    public ReviewStatus reviewStatus() {
        if (review != null) {
            return review.decision() == ReviewDecision.APPROVED ? ReviewStatus.APPROVED : ReviewStatus.REJECTED;
        }
        return reviewReasons.isEmpty() ? ReviewStatus.NOT_REQUIRED : ReviewStatus.PENDING;
    }

    public Optional<Review> review() {
        return Optional.ofNullable(review);
    }

    public Optional<IssuedPolicy> policy() {
        return Optional.ofNullable(policy);
    }

    public QuoteId id() {
        return id;
    }

    public QuoteTerms request() {
        return request;
    }

    public RatedPremium premium() {
        return premium;
    }

    public LocalDate validUntil() {
        return validUntil;
    }

    public Agent createdBy() {
        return createdBy;
    }

    public Instant createdAt() {
        return createdAt;
    }
}
