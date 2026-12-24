package com.northgate.policy.application.service;

import com.northgate.policy.application.port.CurrentAgent;
import com.northgate.policy.application.port.IdempotencyRecord;
import com.northgate.policy.application.port.IdempotencyRepository;
import com.northgate.policy.application.port.OperationLog;
import com.northgate.policy.application.result.Changed;
import com.northgate.policy.application.result.PolicyDetails;
import com.northgate.policy.domain.error.IdempotencyKeyReused;
import com.northgate.policy.domain.error.PolicyChanged;
import com.northgate.policy.domain.error.PolicyNotFound;
import com.northgate.policy.domain.model.Agent;
import com.northgate.policy.domain.model.Policy;
import com.northgate.policy.domain.model.PolicyId;
import com.northgate.policy.domain.repository.PolicyRepository;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Stream;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * The transactions of a change of a stored policy: once for each key, and only from the revision that the agent saw. A
 * bean of its own: a call inside one class skips the transaction.
 */
@Service
class ChangeTransactions {

    private final OperationLog log;
    private final PolicyRepository policies;
    private final IdempotencyRepository keys;
    private final CurrentAgent agent;
    private final Clock clock;
    private final ZoneId zone;

    ChangeTransactions(
            OperationLog log,
            PolicyRepository policies,
            IdempotencyRepository keys,
            CurrentAgent agent,
            Clock clock,
            ZoneId zone) {
        this.log = log;
        this.policies = policies;
        this.keys = keys;
        this.agent = agent;
        this.clock = clock;
        this.zone = zone;
    }

    record Request(
            String agentId,
            UUID key,
            OperationLog.Operation operation,
            String hash,
            PolicyId policyId,
            long expectedRevision) {

        /** @param values the values of the body, which with the operation and the policy make the hash */
        static Request of(
                String agentId,
                UUID key,
                OperationLog.Operation operation,
                PolicyId policyId,
                long expectedRevision,
                String... values) {
            String[] hashed = Stream.concat(Stream.of(policyId.value().toString()), Stream.of(values))
                    .toArray(String[]::new);
            return new Request(
                    agentId, key, operation, RequestHash.of(operation.name(), hashed), policyId, expectedRevision);
        }
    }

    /** What one use case does with the policy. */
    @FunctionalInterface
    interface Change {
        void apply(Policy policy, Agent author, Instant now, LocalDate today);
    }

    /**
     * Runs a change in a transaction. Static, and with the bean as a parameter: a call inside one class would skip the
     * transaction, and after a failure the key is looked for in a new one.
     */
    static Changed once(ChangeTransactions transactions, Request request, Change change) {
        try {
            return transactions.change(request, change);
        } catch (DuplicateKeyException failure) {
            // A request on another policy may have taken the key while this one ran.
            return transactions.repeated(request).orElseThrow(() -> failure);
        }
    }

    /** The key is looked for before the revision is compared: a repeated request has an old one. */
    @Transactional
    public Changed change(Request request, Change change) {
        return log.inTransaction(request.operation(), request.key(), report -> {
            report.policy(request.policyId().value());
            return changeOnce(request, change, report);
        });
    }

    /** The policy of an earlier request with this key, looked for after a failure. */
    @Transactional(readOnly = true)
    public Optional<Changed> repeated(Request request) {
        return log.inTransaction(
                request.operation(),
                request.key(),
                report -> keys.find(request.agentId(), request.key()).map(used -> {
                    // Named only now: a search that finds nothing has no line.
                    report.policy(request.policyId().value());
                    requireSame(request, used);
                    report.replayed();
                    return new Changed(stored(used.policyId(), LocalDate.ofInstant(clock.instant(), zone)), true);
                }));
    }

    private Changed changeOnce(Request request, Change change, OperationLog.Ids report) {
        Policy policy = policies.findForUpdate(request.policyId()).orElseThrow(PolicyNotFound::new);
        // PostgreSQL keeps microseconds: without this, the answers to change and to open would differ.
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        LocalDate today = LocalDate.ofInstant(now, zone);
        Optional<IdempotencyRecord> used = keys.find(request.agentId(), request.key());
        if (used.isPresent()) {
            requireSame(request, used.get());
            report.replayed();
            return new Changed(PolicyDetails.of(policy, today), true);
        }
        if (policy.revision() != request.expectedRevision()) {
            throw new PolicyChanged();
        }
        int movementsBefore = policy.movements().size();
        change.apply(policy, new Agent(agent.id(), agent.name()), now, today);
        policies.save(policy);
        keys.save(new IdempotencyRecord(
                request.agentId(), request.key(), request.operation().name(), request.hash(), request.policyId(), now));
        // Movements are only added, in the order of their number.
        report.movements(policy.movements().stream()
                .skip(movementsBefore)
                .map(movement -> movement.id().value())
                .toList());
        return new Changed(stored(request.policyId(), today), false);
    }

    private static void requireSame(Request request, IdempotencyRecord used) {
        if (!used.requestHash().equals(request.hash())) {
            throw new IdempotencyKeyReused();
        }
    }

    /** Read again after a save: only the repository knows the new revision. */
    private PolicyDetails stored(PolicyId id, LocalDate today) {
        return PolicyDetails.of(policies.findById(id).orElseThrow(PolicyNotFound::new), today);
    }
}
