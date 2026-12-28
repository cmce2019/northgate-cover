package com.northgate.quoting.request;

import com.northgate.quoting.model.QuoteStatus;
import com.northgate.quoting.port.QuoteSort;
import com.northgate.quoting.port.SortDirection;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;

/** The query parameters of the list. One record, so that one answer can name every wrong one. */
public record QuoteListRequest(
        QuoteStatus status,
        QuoteSort sort,
        SortDirection direction,
        @Min(0) Integer page,
        @Min(1) @Max(100) Integer size) {

    public QuoteListRequest {
        direction = direction == null ? SortDirection.ASC : direction;
        page = page == null ? Integer.valueOf(0) : page;
        size = size == null ? Integer.valueOf(20) : size;
    }
}
