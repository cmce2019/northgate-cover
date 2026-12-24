package com.northgate.quoting.infrastructure.web;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.northgate.quoting.application.QuoteDetails;
import com.northgate.quoting.domain.Agent;
import com.northgate.quoting.domain.Quote;
import com.northgate.quoting.domain.QuoteRequest;
import com.northgate.quoting.domain.QuoteStatus;
import com.northgate.rating.api.BusinessType;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/** {@code Quote} in the contract. No quote needs a review yet. */
record QuoteResponse(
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
        List<ReviewReason> reviewReasons,
        @JsonInclude(JsonInclude.Include.NON_NULL) PolicyRef policy) {

    QuoteResponse {
        reviewReasons = List.copyOf(reviewReasons);
    }

    record AgentResponse(String id, String name) {}

    record ReviewReason(String code, String threshold) {}

    record PolicyRef(UUID id, String number) {}

    static QuoteResponse of(QuoteDetails details) {
        Quote quote = details.quote();
        QuoteRequest request = quote.request();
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
                List.of(),
                quote.policy()
                        .map(policy -> new PolicyRef(policy.id(), policy.number()))
                        .orElse(null));
    }
}
