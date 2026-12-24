package com.northgate.quoting.application.service;

import com.northgate.quoting.application.port.CurrentAgent;
import com.northgate.quoting.application.port.OperationLog;
import com.northgate.quoting.application.result.QuoteDetails;
import com.northgate.quoting.domain.error.QuoteNotFound;
import com.northgate.quoting.domain.model.Agent;
import com.northgate.quoting.domain.model.Quote;
import com.northgate.quoting.domain.model.QuoteId;
import com.northgate.quoting.domain.model.ReviewDecision;
import com.northgate.quoting.domain.repository.QuoteRepository;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class ReviewQuote {

    private final OperationLog log;
    private final QuoteRepository quotes;
    private final CurrentAgent agent;
    private final Clock clock;
    private final ZoneId zone;

    ReviewQuote(OperationLog log, QuoteRepository quotes, CurrentAgent agent, Clock clock, ZoneId zone) {
        this.log = log;
        this.quotes = quotes;
        this.agent = agent;
        this.clock = clock;
        this.zone = zone;
    }

    /** The lock makes two reviews of one quote wait for each other, so the second one finds the first. */
    @Transactional
    public QuoteDetails review(UUID id, ReviewDecision decision, String comment) {
        return log.inTransaction(OperationLog.Operation.REVIEW_QUOTE, id, () -> decide(id, decision, comment));
    }

    private QuoteDetails decide(UUID id, ReviewDecision decision, String comment) {
        Quote quote = quotes.findForUpdate(new QuoteId(id)).orElseThrow(QuoteNotFound::new);
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        LocalDate today = LocalDate.ofInstant(now, zone);
        quote.review(decision, comment, new Agent(agent.id(), agent.name()), now, today);
        quotes.save(quote);
        return new QuoteDetails(quote, quote.status(today));
    }
}
