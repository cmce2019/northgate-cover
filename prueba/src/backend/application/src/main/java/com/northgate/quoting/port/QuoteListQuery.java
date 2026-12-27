package com.northgate.quoting.application.port;

import com.northgate.quoting.application.result.QuotePage;
import com.northgate.quoting.domain.model.QuoteStatus;
import java.time.LocalDate;

/** Reads quotes for lists, without loading them as aggregates. */
public interface QuoteListQuery {

    /**
     * Newest first. A page after the last one has no items.
     *
     * @param status only quotes with this status on {@code today}, or {@code null} for all
     */
    QuotePage find(QuoteStatus status, LocalDate today, int page, int size);
}
