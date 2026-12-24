package com.northgate.quoting.application;

import java.util.List;

/**
 * @param page starts at 0
 * @param totalItems of all pages
 */
public record QuotePage(List<QuoteSummary> items, int page, int size, long totalItems) {

    public QuotePage {
        items = List.copyOf(items);
    }

    public long totalPages() {
        return (totalItems + size - 1) / size;
    }
}
