package com.northgate.quoting.infrastructure.persistence.entity;

import com.northgate.quoting.domain.model.Agent;
import com.northgate.quoting.domain.model.IssuedPolicy;
import com.northgate.quoting.domain.model.Quote;
import com.northgate.quoting.domain.model.QuoteId;
import com.northgate.quoting.domain.model.QuoteRequest;
import com.northgate.quoting.domain.model.Review;
import com.northgate.quoting.domain.model.ReviewDecision;
import com.northgate.quoting.domain.model.ReviewReason;
import com.northgate.rating.api.AppliedRating;
import com.northgate.rating.api.RatedPremium;
import com.northgate.shared.Money;
import java.util.Comparator;
import java.util.List;
import java.util.UUID;

public final class QuoteEntityMapper {

    private QuoteEntityMapper() {}

    public static QuoteEntity toEntity(Quote quote) {
        var entity = new QuoteEntity();
        entity.id = quote.id().value();
        QuoteRequest request = quote.request();
        entity.businessName = request.businessName();
        entity.businessType = request.businessType();
        entity.insuredValue = request.insuredValue().amount();
        entity.startDate = request.startDate();
        copy(quote.premium(), entity);
        entity.validUntil = quote.validUntil();
        entity.createdById = quote.createdBy().id();
        entity.createdByName = quote.createdBy().name();
        entity.createdAt = quote.createdAt();
        return update(quote, entity);
    }

    public static QuoteReviewReasonEntity toEntity(UUID id, QuoteId quote, ReviewReason reason) {
        var entity = new QuoteReviewReasonEntity();
        entity.id = id;
        entity.quoteId = quote.value();
        entity.code = reason.code();
        entity.threshold = reason.threshold().amount();
        return entity;
    }

    /** Copies what can change after the quote was created. The reasons never do. */
    public static QuoteEntity update(Quote quote, QuoteEntity entity) {
        entity.reviewStatus = quote.reviewStatus();
        quote.review().ifPresent(review -> {
            entity.reviewComment = review.comment();
            entity.reviewedById = review.reviewer().id();
            entity.reviewedByName = review.reviewer().name();
            entity.reviewedAt = review.reviewedAt();
        });
        quote.policy().ifPresent(policy -> {
            entity.policyId = policy.id();
            entity.policyNumber = policy.number();
        });
        return entity;
    }

    private static void copy(RatedPremium premium, QuoteEntity entity) {
        entity.annualPremium = premium.annualPremium().amount();
        AppliedRating applied = premium.applied();
        entity.ratePerThousand = applied.ratePerThousand();
        entity.loadingThreshold = applied.loadingThreshold().amount();
        entity.loadingFactor = applied.loadingFactor();
        entity.minimumPremium = applied.minimumPremium().amount();
        entity.loadingApplied = applied.loadingApplied();
        entity.minimumApplied = applied.minimumApplied();
    }

    public static Quote toQuote(QuoteEntity entity, List<QuoteReviewReasonEntity> reasons) {
        var request = new QuoteRequest(
                entity.businessName, entity.businessType, new Money(entity.insuredValue), entity.startDate);
        var applied = new AppliedRating(
                entity.ratePerThousand,
                new Money(entity.loadingThreshold),
                entity.loadingFactor,
                new Money(entity.minimumPremium),
                entity.loadingApplied,
                entity.minimumApplied);
        return Quote.restore(
                new QuoteId(entity.id),
                request,
                new RatedPremium(new Money(entity.annualPremium), applied),
                entity.validUntil,
                new Agent(entity.createdById, entity.createdByName),
                entity.createdAt,
                reasons.stream()
                        .sorted(Comparator.comparing((QuoteReviewReasonEntity reason) -> reason.code))
                        .map(reason -> new ReviewReason(reason.code, new Money(reason.threshold)))
                        .toList(),
                review(entity),
                entity.policyId == null ? null : new IssuedPolicy(entity.policyId, entity.policyNumber));
    }

    private static Review review(QuoteEntity entity) {
        if (entity.reviewedAt == null) {
            return null;
        }
        return new Review(
                ReviewDecision.valueOf(entity.reviewStatus.name()),
                entity.reviewComment,
                new Agent(entity.reviewedById, entity.reviewedByName),
                entity.reviewedAt);
    }
}
