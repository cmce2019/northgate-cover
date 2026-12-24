package com.northgate.quoting.infrastructure.web;

import com.northgate.quoting.domain.QuoteStatus;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;

/** The query parameters of the list. One record, so that one answer can name every wrong one. */
record QuoteListRequest(
        QuoteStatus status,
        @Min(0) Integer page,
        @Min(1) @Max(100) Integer size) {

    QuoteListRequest {
        page = page == null ? Integer.valueOf(0) : page;
        size = size == null ? Integer.valueOf(20) : size;
    }
}
