package com.northgate.policy.application;

import com.northgate.policy.domain.Agent;
import com.northgate.policy.domain.MovementId;
import com.northgate.policy.domain.Policy;
import com.northgate.policy.domain.PolicyId;
import com.northgate.policy.domain.PolicyNotFound;
import com.northgate.policy.domain.PolicyNumber;
import com.northgate.policy.domain.PolicyRepository;
import com.northgate.quoting.api.ConvertedQuote;
import com.northgate.quoting.api.QuoteConversion;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** The transactions of {@link IssuePolicy}. A bean of its own: a call inside one class skips the transaction. */
@Service
class IssueTransactions {

    private final QuoteConversion quotes;
    private final PolicyRepository policies;
    private final IdempotencyRepository keys;
    private final PolicyNumbers numbers;
    private final IdGenerator ids;
    private final CurrentAgent agent;
    private final Clock clock;
    private final ZoneId zone;

    IssueTransactions(
            QuoteConversion quotes,
            PolicyRepository policies,
            IdempotencyRepository keys,
            PolicyNumbers numbers,
            IdGenerator ids,
            CurrentAgent agent,
            Clock clock,
            ZoneId zone) {
        this.quotes = quotes;
        this.policies = policies;
        this.keys = keys;
        this.numbers = numbers;
        this.ids = ids;
        this.agent = agent;
        this.clock = clock;
        this.zone = zone;
    }

    record Request(String agentId, UUID key, String hash, String operation, UUID quoteId) {}

    @Transactional
    public Issued issue(Request request) {
        return repeated(request).orElseGet(() -> issueNew(request));
    }

    /** The policy of an earlier request with this key. */
    @Transactional(readOnly = true)
    public Optional<Issued> repeated(Request request) {
        return keys.find(request.agentId(), request.key()).map(used -> {
            if (!used.requestHash().equals(request.hash())) {
                throw new IdempotencyKeyReused();
            }
            Policy policy = policies.findById(used.policyId()).orElseThrow(PolicyNotFound::new);
            return new Issued(PolicyDetails.of(policy, today(clock.instant())), true);
        });
    }

    private Issued issueNew(Request request) {
        // PostgreSQL keeps microseconds: without this, the answers to issue and to open would differ.
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        var id = new PolicyId(ids.newId());
        PolicyNumber number = numbers.next();
        ConvertedQuote quote = quotes.convert(request.quoteId(), id.value(), number.value());
        var author = new Agent(agent.id(), agent.name());
        Policy policy = Policy.issueFrom(id, number, quote, author, now, () -> new MovementId(ids.newId()));
        policies.save(policy);
        keys.save(
                new IdempotencyRecord(request.agentId(), request.key(), request.operation(), request.hash(), id, now));
        return new Issued(PolicyDetails.of(policy, today(now)), false);
    }

    private LocalDate today(Instant now) {
        return LocalDate.ofInstant(now, zone);
    }
}
