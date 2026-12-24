package com.northgate.policy.application.result;

import java.util.List;

/**
 * @param page starts at 0
 * @param totalItems of all pages
 */
public record PolicyPage(List<PolicySummary> items, int page, int size, long totalItems) {

    public PolicyPage {
        items = List.copyOf(items);
    }

    public long totalPages() {
        return (totalItems + size - 1) / size;
    }
}
