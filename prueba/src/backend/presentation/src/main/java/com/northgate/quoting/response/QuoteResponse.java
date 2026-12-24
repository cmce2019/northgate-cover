package com.northgate.quoting.response;

import com.northgate.quoting.model.Agent;
import com.northgate.quoting.model.Quote;
import com.northgate.quoting.model.QuoteStatus;
import com.northgate.quoting.model.QuoteTerms;
import com.northgate.quoting.result.QuoteDetails;
import com.northgate.rating.contract.BusinessType;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/** {@code Quote} in the contract. No quote needs a review or has a policy yet. */
public record QuoteResponse(
        UUID id,
        String businessName,
        BusinessType businessType,
        String insuredValue,
        LocalDate startDate,
        String annualPremium,
        LocalDate validUntil,
        QuoteStatus status,
        Instant createdAt,
        AgentResponse createdBy,
        List<ReviewReason> reviewReasons) {

    public QuoteResponse {
        reviewReasons = List.copyOf(reviewReasons);
    }

    public record AgentResponse(String id, String name) {}

    public record ReviewReason(String code, String threshold) {}

    public static QuoteResponse of(QuoteDetails details) {
        Quote quote = details.quote();
        QuoteTerms request = quote.request();
        Agent creator = quote.createdBy();
        return new QuoteResponse(
                quote.id().value(),
                request.businessName(),
                request.businessType(),
                request.insuredValue().toString(),
                request.startDate(),
                quote.premium().annualPremium().toString(),
                quote.validUntil(),
                details.status(),
                quote.createdAt(),
                new AgentResponse(creator.id(), creator.name()),
                List.of());
    }
}
