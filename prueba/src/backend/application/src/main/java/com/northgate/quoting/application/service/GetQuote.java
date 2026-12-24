package com.northgate.quoting.application.service;

import com.northgate.quoting.application.result.QuoteDetails;
import com.northgate.quoting.domain.error.QuoteNotFound;
import com.northgate.quoting.domain.model.Quote;
import com.northgate.quoting.domain.model.QuoteId;
import com.northgate.quoting.domain.repository.QuoteRepository;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class GetQuote {

    private final QuoteRepository quotes;
    private final Clock clock;
    private final ZoneId zone;

    GetQuote(QuoteRepository quotes, Clock clock, ZoneId zone) {
        this.quotes = quotes;
        this.clock = clock;
        this.zone = zone;
    }

    @Transactional(readOnly = true)
    public QuoteDetails byId(UUID id) {
        Quote quote = quotes.findById(new QuoteId(id)).orElseThrow(QuoteNotFound::new);
        return new QuoteDetails(quote, quote.status(LocalDate.ofInstant(clock.instant(), zone)));
    }
}
