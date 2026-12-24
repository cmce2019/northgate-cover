package com.northgate.quoting.model;

import com.northgate.quoting.error.StartDateOutOfRange;
import com.northgate.rating.contract.PremiumRating;
import com.northgate.rating.contract.RatedPremium;
import java.time.Instant;
import java.time.LocalDate;

/** An offer. Its premium and last valid day are fixed when it is created. */
public final class Quote {

    private final QuoteId id;
    private final QuoteTerms request;
    private final RatedPremium premium;
    private final LocalDate validUntil;
    private final Agent createdBy;
    private final Instant createdAt;

    private Quote(
            QuoteId id,
            QuoteTerms request,
            RatedPremium premium,
            LocalDate validUntil,
            Agent createdBy,
            Instant createdAt) {
        this.id = id;
        this.request = request;
        this.premium = premium;
        this.validUntil = validUntil;
        this.createdBy = createdBy;
        this.createdAt = createdAt;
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
            PremiumRating rating) {
        LocalDate latestStart = today.plusDays(rules.maxStartDaysAhead());
        if (request.startDate().isBefore(today) || request.startDate().isAfter(latestStart)) {
            throw new StartDateOutOfRange(today, latestStart);
        }
        RatedPremium premium = rating.rate(request.businessType(), request.insuredValue());
        return new Quote(id, request, premium, today.plusDays(rules.validityDays()), creator, now);
    }

    /** A stored quote. Nothing is checked or calculated again. */
    public static Quote restore(
            QuoteId id,
            QuoteTerms request,
            RatedPremium premium,
            LocalDate validUntil,
            Agent createdBy,
            Instant createdAt) {
        return new Quote(id, request, premium, validUntil, createdBy, createdAt);
    }

    public QuoteStatus status(LocalDate today) {
        return today.isAfter(validUntil) ? QuoteStatus.EXPIRED : QuoteStatus.READY;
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
