package com.northgate.quoting.application.service;

import com.northgate.quoting.api.ConvertedQuote;
import com.northgate.quoting.api.QuoteConversion;
import com.northgate.quoting.domain.error.QuoteNotFound;
import com.northgate.quoting.domain.model.Quote;
import com.northgate.quoting.domain.model.QuoteId;
import com.northgate.quoting.domain.model.QuoteRequest;
import com.northgate.quoting.domain.repository.QuoteRepository;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
class ConvertQuote implements QuoteConversion {

    private final QuoteRepository quotes;
    private final Clock clock;
    private final ZoneId zone;

    ConvertQuote(QuoteRepository quotes, Clock clock, ZoneId zone) {
        this.quotes = quotes;
        this.clock = clock;
        this.zone = zone;
    }

    /** Never a transaction of its own: a quote is only converted together with its policy. */
    @Override
    @Transactional(propagation = Propagation.MANDATORY)
    public ConvertedQuote convert(UUID quoteId, UUID policyId, String policyNumber) {
        Quote quote = quotes.findForUpdate(new QuoteId(quoteId)).orElseThrow(QuoteNotFound::new);
        quote.convert(policyId, policyNumber, LocalDate.ofInstant(clock.instant(), zone));
        quotes.save(quote);
        QuoteRequest request = quote.request();
        return new ConvertedQuote(
                quoteId,
                request.businessName(),
                request.businessType(),
                request.insuredValue(),
                request.startDate(),
                quote.premium());
    }
}
