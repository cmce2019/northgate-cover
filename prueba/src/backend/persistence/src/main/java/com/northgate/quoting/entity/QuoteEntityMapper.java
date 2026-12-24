package com.northgate.quoting.entity;

import com.northgate.quoting.model.Agent;
import com.northgate.quoting.model.IssuedPolicy;
import com.northgate.quoting.model.Quote;
import com.northgate.quoting.model.QuoteId;
import com.northgate.quoting.model.QuoteTerms;
import com.northgate.quoting.model.ReviewReason;
import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.Money;
import java.util.List;

public final class QuoteEntityMapper {

    private QuoteEntityMapper() {}

    public static QuoteEntity toEntity(Quote quote) {
        var entity = new QuoteEntity();
        entity.id = quote.id().value();
        QuoteTerms request = quote.request();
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

    /** Copies what can change after the quote was created. */
    public static QuoteEntity update(Quote quote, QuoteEntity entity) {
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

    public static Quote toQuote(QuoteEntity entity) {
        var request = new QuoteTerms(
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
                List.of(),
                entity.policyId == null ? null : new IssuedPolicy(entity.policyId, entity.policyNumber));
    }
}
