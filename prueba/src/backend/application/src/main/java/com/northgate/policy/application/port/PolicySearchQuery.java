package com.northgate.policy.application.port;

import com.northgate.policy.application.result.PolicyPage;
import com.northgate.policy.domain.model.PolicyStatus;
import java.time.LocalDate;

/** Reads policies for the search, without loading them as aggregates. */
public interface PolicySearchQuery {

    /**
     * Newest first. A page after the last one has no items.
     *
     * @param text only policies with this text in the number or the business name, ignoring case, or {@code null} for
     *     all. No character of it is a wildcard
     * @param status only policies with this status on {@code today}, or {@code null} for all
     */
    PolicyPage find(String text, PolicyStatus status, LocalDate today, int page, int size);
}
