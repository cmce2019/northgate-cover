package com.northgate.policy.response;

import com.northgate.policy.model.PolicyStatus;
import com.northgate.policy.result.PolicyPage;
import com.northgate.policy.result.PolicySummary;
import com.northgate.rating.contract.BusinessType;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

/** {@code PolicyPage} in the contract. */
public record PolicyPageResponse(List<Item> items, int page, int size, long totalItems, long totalPages) {

    public PolicyPageResponse {
        items = List.copyOf(items);
    }

    /** {@code PolicySummary} in the contract. */
    public record Item(
            UUID id,
            String number,
            String businessName,
            BusinessType businessType,
            PolicyStatus status,
            LocalDate termStart,
            LocalDate termEnd) {}

    public static PolicyPageResponse of(PolicyPage page) {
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
