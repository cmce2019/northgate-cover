package com.northgate.policy.service;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.policy.command.EndorsePolicyCommand;
import com.northgate.policy.command.PreviewEndorsementCommand;
import com.northgate.policy.model.MovementId;
import com.northgate.policy.model.Policy;
import com.northgate.policy.model.PolicyId;
import com.northgate.policy.model.PolicyNumber;
import com.northgate.policy.port.IdempotencyRecord;
import com.northgate.policy.port.IdempotencyRepository;
import com.northgate.policy.repository.PolicyRepository;
import com.northgate.policy.result.EndorsementPreview;
import com.northgate.quoting.contract.ConvertedQuote;
import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.PremiumRating;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.Agent;
import com.northgate.shared.CurrentAgent;
import com.northgate.shared.Money;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;

class EndorsePolicyTest {
    private static final ZoneId MADRID = ZoneId.of("Europe/Madrid");
    // In Madrid it is the 24th.
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-12-23T23:30:00.123456789Z"), ZoneOffset.UTC);
    private static final LocalDate LATER = LocalDate.parse("2027-06-24");
    private static final UUID KEY = UUID.randomUUID();

    private final Map<PolicyId, Policy> stored = new HashMap<>();
    private final Map<String, IdempotencyRecord> records = new HashMap<>();
    private final List<String> calls = new ArrayList<>();
    private RuntimeException keyFailure;
    private Runnable beforeKeyFailure = () -> {};
    private final InMemoryOperationLog log = new InMemoryOperationLog();
    private Policy policy;

    private final PolicyRepository policies = new PolicyRepository() {
        @Override
        public Optional<Policy> findById(PolicyId id) {
            return Optional.ofNullable(stored.get(id)).map(found -> revised(found, found.revision()));
        }

        @Override
        public Optional<Policy> findForUpdate(PolicyId id) {
            calls.add("lock");
            return findById(id);
        }

        /** As the database does it: the stored policy has the next revision. */
        @Override
        public void save(Policy saved) {
            assertThat(log.working).as("saved in a transaction of the log").isTrue();
            calls.add("save");
            stored.put(saved.id(), revised(saved, saved.revision() + 1));
        }
    };
    private final IdempotencyRepository keys = new IdempotencyRepository() {
        @Override
        public Optional<IdempotencyRecord> find(String agentId, UUID key) {
            calls.add("key");
            return Optional.ofNullable(records.get(agentId + key));
        }

        @Override
        public void save(IdempotencyRecord record) {
            if (keyFailure != null) {
                beforeKeyFailure.run();
                throw keyFailure;
            }
            records.put(record.agentId() + record.key(), record);
        }
    };
    private final CurrentAgent agent = new CurrentAgent() {
        @Override
        public String id() {
            return "agent-b";
        }

        @Override
        public String name() {
            return "Agent B";
        }
    };
    private final PremiumRating rating = (type, value) -> new RatedPremium(Money.of("1386.00"), applied());

    private final EndorsePolicy endorsePolicy = new EndorsePolicy(
            new ChangeTransactions(log, policies, keys, agent, CLOCK, MADRID), agent, rating, UUID::randomUUID);

    private final PreviewEndorsement previewEndorsement = new PreviewEndorsement(
            new ChangeTransactions(log, policies, keys, agent, CLOCK, MADRID), rating, UUID::randomUUID);

    private static AppliedRating applied() {
        return new AppliedRating(BigDecimal.ONE, Money.of("1.00"), BigDecimal.ONE, Money.of("150.00"), true, false);
    }

    private static Policy revised(Policy policy, long revision) {
        var header = new Policy.Header(
                policy.id(),
                policy.number(),
                policy.quoteId(),
                policy.businessName(),
                policy.businessType(),
                policy.term(),
                policy.createdAt());
        return Policy.restore(
                header, policy.cancelledFrom().orElse(null), policy.versions(), policy.movements(), revision);
    }

    @BeforeEach
    void issued() {
        var quote = new ConvertedQuote(
                UUID.randomUUID(),
                "First Shop",
                BusinessType.RETAIL_SHOP,
                Money.of("300000.00"),
                LocalDate.parse("2026-12-23"),
                new RatedPremium(Money.of("630.00"), applied()));
        policy = Policy.issueFrom(
                new PolicyId(UUID.randomUUID()),
                PolicyNumber.of(1),
                quote,
                new Agent("agent-a", "Agent A"),
                Instant.parse("2026-12-23T09:00:00Z"),
                () -> new MovementId(UUID.randomUUID()));
        stored.put(policy.id(), policy);
    }

    private EndorsePolicyCommand command(UUID key, long revision) {
        return new EndorsePolicyCommand(policy.id().value(), Money.of("600000.00"), LATER, "New stock", key, revision);
    }

    private PreviewEndorsementCommand proposal(long revision) {
        return new PreviewEndorsementCommand(policy.id().value(), Money.of("600000.00"), LATER, "New stock", revision);
    }

    @Test
    void S23_AC3_a_preview_takes_no_lock_reads_no_key_and_saves_nothing() {
        EndorsementPreview preview = previewEndorsement.preview(proposal(0));

        assertThat(preview.amount()).isEqualTo(Money.of("376.96"));
        assertThat(calls).isEmpty();
        assertThat(records).isEmpty();
        assertThat(log.lines).isEmpty();
        assertThat(stored.get(policy.id()).versions()).hasSize(1);

        endorsePolicy.endorse(command(KEY, 0));

        assertThat(calls).containsExactly("lock", "key", "save");
        assertThat(records).hasSize(1);
        assertThat(log.lines).hasSize(1);
        assertThat(stored.get(policy.id()).versions()).hasSize(2);
    }
}
