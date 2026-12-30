package com.northgate.policy.port;

import com.northgate.policy.model.PolicyStatus;
import com.northgate.policy.result.PolicyPage;
import com.northgate.shared.SortDirection;
import java.time.LocalDate;

/** Reads policies for the search, without loading them as aggregates. */
public interface PolicySearchQuery {

    /**
     * A page after the last one has no items.
     *
     * @param text only policies with this text in the number or the business name, ignoring case, or {@code null} for
     *     all. No character of it is a wildcard
     * @param status only policies with this status on {@code today}, or {@code null} for all
     * @param sort the column of the order, then the ID in the same direction, or {@code null} for newest first. The
     *     number is never equal, so it needs no ID
     * @param direction the one of {@code sort}, which means nothing without it
     */
    PolicyPage find(
            String text,
            PolicyStatus status,
            PolicySort sort,
            SortDirection direction,
            LocalDate today,
            int page,
            int size);
}
