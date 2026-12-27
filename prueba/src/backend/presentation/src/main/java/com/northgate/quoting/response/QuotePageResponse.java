package com.northgate.quoting.infrastructure.web.response;

import com.northgate.quoting.application.result.QuotePage;
import com.northgate.quoting.application.result.QuoteSummary;
import com.northgate.quoting.domain.model.QuoteStatus;
import com.northgate.rating.api.BusinessType;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/** {@code QuotePage} in the contract. */
public record QuotePageResponse(List<Item> items, int page, int size, long totalItems, long totalPages) {

    public QuotePageResponse {
        items = List.copyOf(items);
    }

    /** {@code QuoteSummary} in the contract. */
    public record Item(
            UUID id,
            String businessName,
            BusinessType businessType,
            String insuredValue,
            String annualPremium,
            LocalDate startDate,
            LocalDate validUntil,
            QuoteStatus status,
            QuoteResponse.AgentResponse createdBy) {}

    public static QuotePageResponse of(QuotePage page) {
        var items = page.items().stream().map(QuotePageResponse::item).toList();
        return new QuotePageResponse(items, page.page(), page.size(), page.totalItems(), page.totalPages());
    }

    private static Item item(QuoteSummary quote) {
        return new Item(
                quote.id(),
                quote.businessName(),
                quote.businessType(),
                quote.insuredValue().toString(),
                quote.annualPremium().toString(),
                quote.startDate(),
                quote.validUntil(),
                quote.status(),
                new QuoteResponse.AgentResponse(
                        quote.createdBy().id(), quote.createdBy().name()));
    }
}
