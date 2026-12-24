package com.northgate.quoting.service;

import com.northgate.quoting.error.QuoteNotFound;
import com.northgate.quoting.model.Quote;
import com.northgate.quoting.model.QuoteId;
import com.northgate.quoting.repository.QuoteRepository;
import com.northgate.quoting.result.QuoteDetails;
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

    public GetQuote(QuoteRepository quotes, Clock clock, ZoneId zone) {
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
