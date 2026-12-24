
package com.northgate.policy.service;

import com.northgate.policy.error.IdempotencyKeyReused;
import com.northgate.policy.error.PolicyChanged;
import com.northgate.policy.error.PolicyNotFound;
import com.northgate.policy.model.Agent;
import com.northgate.policy.model.Policy;
import com.northgate.policy.model.PolicyId;
import com.northgate.policy.model.PolicyVersion;
import com.northgate.policy.model.PremiumMovement;
import com.northgate.policy.port.CurrentAgent;
import com.northgate.policy.port.IdempotencyRecord;
import com.northgate.policy.port.IdempotencyRepository;
import com.northgate.policy.repository.PolicyRepository;
import com.northgate.policy.result.Changed;
import com.northgate.policy.result.PolicyDetails;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.temporal.ChronoUnit;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * The transactions of a change of a stored policy: once for each key, and only from the revision that the agent saw. A
 * bean of its own: a call inside one class skips the transaction.
 */
@Service
class ChangeTransactions {

    private final PolicyRepository policies;
    private final IdempotencyRepository keys;
    private final CurrentAgent agent;
    private final Clock clock;
    private final ZoneId zone;

    ChangeTransactions(
            PolicyRepository policies, IdempotencyRepository keys, CurrentAgent agent, Clock clock, ZoneId zone) {
        this.policies = policies;
        this.keys = keys;
        this.agent = agent;
        this.clock = clock;
        this.zone = zone;
    }

    record Request(String agentId, UUID key, String operation, String hash, PolicyId policyId, long expectedRevision) {}

    /** What one use case does with the policy. */
    @FunctionalInterface
    interface Change {
        void apply(Policy policy, Agent author, Instant now, LocalDate today);
    }

    /** The key is looked for before the revision is compared: a repeated request has an old one. */
    @Transactional
    public Changed change(Request request, Change change) {
        Policy policy = policies.findForUpdate(request.policyId()).orElseThrow(PolicyNotFound::new);
        // PostgreSQL keeps microseconds: without this, the answers to change and to open would differ.
        Instant now = clock.instant().truncatedTo(ChronoUnit.MICROS);
        LocalDate today = LocalDate.ofInstant(now, zone);
        Optional<IdempotencyRecord> used = keys.find(request.agentId(), request.key());
        if (used.isPresent()) {
            requireSame(request, used.get());
            return new Changed(PolicyDetails.of(policy, today), true);
        }
        if (policy.revision() != request.expectedRevision()) {
            throw new PolicyChanged();
        }
        change.apply(policy, new Agent(agent.id(), agent.name()), now, today);
        policies.save(policy);
        keys.save(new IdempotencyRecord(
                request.agentId(), request.key(), request.operation(), request.hash(), request.policyId(), now));
        return new Changed(stored(request.policyId(), today), false);
    }

    /** The policy of an earlier request with this key. */
    @Transactional(readOnly = true)
    public Optional<Changed> repeated(Request request) {
        return keys.find(request.agentId(), request.key()).map(used -> {
            requireSame(request, used);
            return new Changed(stored(used.policyId(), LocalDate.ofInstant(clock.instant(), zone)), true);
        });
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
