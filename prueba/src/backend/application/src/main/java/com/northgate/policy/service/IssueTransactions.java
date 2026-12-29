package com.northgate.policy.service;

import com.northgate.policy.error.IdempotencyKeyReused;
import com.northgate.policy.error.PolicyNotFound;
import com.northgate.policy.model.Policy;
import com.northgate.policy.port.IdempotencyRecord;
import com.northgate.policy.port.IdempotencyRepository;
import com.northgate.policy.port.OperationLog;
import com.northgate.policy.repository.PolicyRepository;
import com.northgate.policy.result.Issued;
import com.northgate.policy.result.PolicyDetails;
import com.northgate.quoting.contract.QuoteConversion;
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

    private final OperationLog log;
    private final QuoteConversion quotes;
    private final PolicyRepository policies;
    private final IdempotencyRepository keys;
    private final PolicyFactory factory;
    private final Clock clock;
    private final ZoneId zone;

    IssueTransactions(
            OperationLog log,
            QuoteConversion quotes,
            PolicyRepository policies,
            IdempotencyRepository keys,
            PolicyFactory factory,
            Clock clock,
            ZoneId zone) {
        this.log = log;
        this.quotes = quotes;
        this.policies = policies;
        this.keys = keys;
        this.factory = factory;
        this.clock = clock;
        this.zone = zone;
    }

    record Request(String agentId, UUID key, String hash, String operation, UUID quoteId) {}

    @Transactional
    public Issued issue(Request request) {
        return log.inTransaction(OperationLog.Operation.ISSUE_POLICY, request.key(), report -> {
            report.quote(request.quoteId());
            return earlier(request, report).orElseGet(() -> issueNew(request, report));
        });
    }

    /** The policy of an earlier request with this key, looked for after a failure. */
    @Transactional(readOnly = true)
    public Optional<Issued> repeated(Request request) {
        return log.inTransaction(OperationLog.Operation.ISSUE_POLICY, request.key(), report -> {
            report.quote(request.quoteId());
            return earlier(request, report);
        });
    }

    private Optional<Issued> earlier(Request request, OperationLog.Ids report) {
        return keys.find(request.agentId(), request.key()).map(used -> {
            if (!used.requestHash().equals(request.hash())) {
                throw new IdempotencyKeyReused();
            }
            report.policy(used.policyId().value());
            report.replayed();
            Policy policy = policies.findById(used.policyId()).orElseThrow(PolicyNotFound::new);
            return new Issued(PolicyDetails.of(policy, today(clock.instant())), true);
        });
    }

    private Issued issueNew(Request request, OperationLog.Ids report) {
        // PostgreSQL keeps microseconds: without this, the answers to issue and to open would differ.
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        Policy policy =
                factory.create(now, (id, number) -> quotes.convert(request.quoteId(), id.value(), number.value()));
        policies.save(policy);
        keys.save(new IdempotencyRecord(
                request.agentId(), request.key(), request.operation(), request.hash(), policy.id(), now));
        // Only now: before the saves the policy does not exist.
        report.policy(policy.id().value());
        report.movements(policy.movements().stream()
                .map(movement -> movement.id().value())
                .toList());
        return new Issued(PolicyDetails.of(policy, today(now)), false);
    }

    private LocalDate today(Instant now) {
        return LocalDate.ofInstant(now, zone);
    }
}
