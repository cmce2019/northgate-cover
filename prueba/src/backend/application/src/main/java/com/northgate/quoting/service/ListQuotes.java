package com.northgate.quoting.service;

import com.northgate.quoting.model.QuoteStatus;
import com.northgate.quoting.port.QuoteListQuery;
import com.northgate.quoting.port.QuoteSort;
import com.northgate.quoting.port.SortDirection;
import com.northgate.quoting.result.QuotePage;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ListQuotes {

    private final QuoteListQuery quotes;
    private final Clock clock;
    private final ZoneId zone;

    ListQuotes(QuoteListQuery quotes, Clock clock, ZoneId zone) {
        this.quotes = quotes;
        this.clock = clock;
        this.zone = zone;
    }

    /**
     * @param status {@code null} for all
     * @param sort {@code null} for newest first
     */
    @Transactional(readOnly = true)
    public QuotePage list(QuoteStatus status, QuoteSort sort, SortDirection direction, int page, int size) {
        return quotes.find(status, sort, direction, LocalDate.ofInstant(clock.instant(), zone), page, size);
    }
}
