package com.northgate.policy.infrastructure.web.search;

import com.northgate.policy.application.search.PolicyPage;
import com.northgate.policy.application.search.PolicySummary;
import com.northgate.policy.domain.PolicyStatus;
import com.northgate.rating.api.BusinessType;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/** {@code PolicyPage} in the contract. */
record PolicyPageResponse(List<Item> items, int page, int size, long totalItems, long totalPages) {

    PolicyPageResponse {
        items = List.copyOf(items);
    }

    /** {@code PolicySummary} in the contract. */
    record Item(
            UUID id,
            String number,
            String businessName,
            BusinessType businessType,
            PolicyStatus status,
            LocalDate termStart,
            LocalDate termEnd) {}

    static PolicyPageResponse of(PolicyPage page) {
        var items = page.items().stream().map(PolicyPageResponse::item).toList();
        return new PolicyPageResponse(items, page.page(), page.size(), page.totalItems(), page.totalPages());
    }

    private static Item item(PolicySummary policy) {
        return new Item(
                policy.id().value(),
                policy.number().value(),
                policy.businessName(),
                policy.businessType(),
                policy.status(),
                policy.termStart(),
                policy.termEnd());
    }
}
