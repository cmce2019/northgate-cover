package com.northgate.quoting.service;

import com.northgate.quoting.error.QuoteNotFound;
import com.northgate.quoting.model.Agent;
import com.northgate.quoting.model.Quote;
import com.northgate.quoting.model.QuoteId;
import com.northgate.quoting.port.CurrentAgent;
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
    private final CurrentAgent agent;
    private final Clock clock;
    private final ZoneId zone;

    GetQuote(QuoteRepository quotes, CurrentAgent agent, Clock clock, ZoneId zone) {
        this.quotes = quotes;
        this.agent = agent;
        this.clock = clock;
        this.zone = zone;
    }

    @Transactional(readOnly = true)
    public QuoteDetails byId(UUID id) {
        Quote quote = quotes.findById(new QuoteId(id)).orElseThrow(QuoteNotFound::new);
        LocalDate today = LocalDate.ofInstant(clock.instant(), zone);
        return QuoteDetails.of(quote, new Agent(agent.id(), agent.name()), today);
    }
}
