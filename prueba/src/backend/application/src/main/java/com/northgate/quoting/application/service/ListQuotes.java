package com.northgate.quoting.application.service;

import com.northgate.quoting.application.port.QuoteListQuery;
import com.northgate.quoting.application.result.QuotePage;
import com.northgate.quoting.domain.model.QuoteStatus;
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

    /** @param status {@code null} for all */
    @Transactional(readOnly = true)
    public QuotePage list(QuoteStatus status, int page, int size) {
        return quotes.find(status, LocalDate.ofInstant(clock.instant(), zone), page, size);
    }
}
