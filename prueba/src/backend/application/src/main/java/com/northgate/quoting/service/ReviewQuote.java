package com.northgate.quoting.service;

import com.northgate.quoting.error.QuoteNotFound;
import com.northgate.quoting.model.Agent;
import com.northgate.quoting.model.Quote;
import com.northgate.quoting.model.QuoteId;
import com.northgate.quoting.model.ReviewDecision;
import com.northgate.quoting.port.CurrentAgent;
import com.northgate.quoting.port.OperationLog;
import com.northgate.quoting.repository.QuoteRepository;
import com.northgate.quoting.result.QuoteDetails;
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
        var reviewer = new Agent(agent.id(), agent.name());
        quote.review(decision, comment, reviewer, now, today);
        quotes.save(quote);
        return QuoteDetails.of(quote, reviewer, today);
    }
}
