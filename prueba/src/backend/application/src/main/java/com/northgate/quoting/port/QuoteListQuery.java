package com.northgate.quoting.port;

import com.northgate.quoting.model.QuoteStatus;
import com.northgate.quoting.result.QuotePage;
import com.northgate.shared.SortDirection;
import java.time.LocalDate;

/** Reads quotes for lists, without loading them as aggregates. */
public interface QuoteListQuery {

    /**
     * A page after the last one has no items.
     *
     * @param status only quotes with this status on {@code today}, or {@code null} for all
     * @param sort the column of the order, then the ID in the same direction, or {@code null} for newest first
     * @param direction the one of {@code sort}, which means nothing without it
     */
    QuotePage find(QuoteStatus status, QuoteSort sort, SortDirection direction, LocalDate today, int page, int size);
}
