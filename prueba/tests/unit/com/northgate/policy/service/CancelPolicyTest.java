package com.northgate.policy.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.tuple;

import com.northgate.policy.command.CancelPolicyCommand;
import com.northgate.policy.command.PreviewCancellationCommand;
import com.northgate.policy.model.MovementId;
import com.northgate.policy.model.Policy;
import com.northgate.policy.model.PolicyId;
import com.northgate.policy.model.PolicyNumber;
import com.northgate.policy.model.PremiumMovement;
import com.northgate.policy.port.IdempotencyRecord;
import com.northgate.policy.port.IdempotencyRepository;
import com.northgate.policy.repository.PolicyRepository;
import com.northgate.policy.result.CancellationPreview;
import com.northgate.quoting.contract.ConvertedQuote;
import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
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

class CancelPolicyTest {
    private static final ZoneId MADRID = ZoneId.of("Europe/Madrid");
    // In Madrid it is the 24th.
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-12-23T23:30:00.123456789Z"), ZoneOffset.UTC);
    private static final LocalDate LATER = LocalDate.parse("2027-06-24");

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

    private final PreviewCancellation previewCancellation = new PreviewCancellation(
            new ChangeTransactions(log, policies, keys, agent, CLOCK, MADRID), UUID::randomUUID);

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

    private CancelPolicyCommand command(UUID key, long revision) {
        return new CancelPolicyCommand(policy.id().value(), LATER, "Shop closed", key, revision);
    }

    /** The endorsement from 24 June has not started on 6 June, so it is undone and only the first premium is refunded. */
    @Test
    void S23_AC2_a_preview_shows_each_reversal_and_adds_it_to_the_refund() {
        policy.endorse(
                Money.of("600000.00"),
                LATER,
                "New stock",
                new Agent("agent-a", "Agent A"),
                Instant.parse("2026-12-23T09:00:00Z"),
                LocalDate.parse("2026-12-23"),
                () -> new MovementId(UUID.randomUUID()),
                (type, value) -> new RatedPremium(Money.of("1386.00"), applied()));

        CancellationPreview preview = previewCancellation.preview(
                new PreviewCancellationCommand(policy.id().value(), LocalDate.parse("2027-06-06"), "Shop closed", 0));

        assertThat(preview.daysRemaining()).isEqualTo(200);
        assertThat(preview.lastDayWithCover()).isEqualTo(LocalDate.parse("2027-06-05"));
        // 756.00 x 182 / 365 = 376.964..., and 630.00 x 200 / 365 = 345.205...
        assertThat(preview.reversals())
                .extracting(PremiumMovement::effectiveDate, PremiumMovement::amount)
                .containsExactly(tuple(LATER, Money.of("-376.96")));
        assertThat(preview.refund()).isEqualTo(Money.of("-345.21"));
        assertThat(preview.total()).isEqualTo(Money.of("-722.17"));
    }
}
