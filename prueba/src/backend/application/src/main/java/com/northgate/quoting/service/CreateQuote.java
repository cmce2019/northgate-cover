package com.northgate.quoting.service;

import com.northgate.quoting.model.Agent;
import com.northgate.quoting.model.Quote;
import com.northgate.quoting.model.QuoteId;
import com.northgate.quoting.model.QuoteTerms;
import com.northgate.quoting.model.QuotingRules;
import com.northgate.quoting.port.CurrentAgent;
import com.northgate.quoting.port.IdGenerator;
import com.northgate.quoting.port.OperationLog;
import com.northgate.quoting.repository.QuoteRepository;
import com.northgate.quoting.result.QuoteDetails;
import com.northgate.quoting.review.ReviewRule;
import com.northgate.rating.contract.PremiumRating;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class CreateQuote {

    private final OperationLog log;
    private final QuoteRepository quotes;
    private final CurrentAgent agent;
    private final IdGenerator ids;
    private final PremiumRating rating;
    private final QuotingRules rules;
    private final ReviewRule reviewRule;
    private final Clock clock;
    private final ZoneId zone;

    public CreateQuote(
            OperationLog log,
            QuoteRepository quotes,
            CurrentAgent agent,
            IdGenerator ids,
            PremiumRating rating,
            QuotingRules rules,
            ReviewRule reviewRule,
            Clock clock,
            ZoneId zone) {
        this.log = log;
        this.quotes = quotes;
        this.agent = agent;
        this.ids = ids;
        this.rating = rating;
        this.rules = rules;
        this.reviewRule = reviewRule;
        this.clock = clock;
        this.zone = zone;
    }

    @Transactional
    public QuoteDetails create(QuoteTerms request) {
        var id = new QuoteId(ids.newId());
        return log.inTransaction(OperationLog.Operation.CREATE_QUOTE, id.value(), () -> createNew(id, request));
    }

    private QuoteDetails createNew(QuoteId id, QuoteTerms request) {
        // PostgreSQL keeps microseconds: without this, the answers to create and to open would differ.
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        LocalDate today = LocalDate.ofInstant(now, zone);
        var creator = new Agent(agent.id(), agent.name());
        Quote quote = Quote.create(id, request, creator, now, today, rules, reviewRule, rating);
        quotes.save(quote);
        return new QuoteDetails(quote, quote.status(today));
    }
}
