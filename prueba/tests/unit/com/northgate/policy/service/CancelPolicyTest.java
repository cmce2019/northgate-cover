package com.northgate.policy.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;
import static org.assertj.core.api.Assertions.tuple;

import com.northgate.policy.command.CancelPolicyCommand;
import com.northgate.policy.command.PreviewCancellationCommand;
import com.northgate.policy.error.PolicyChanged;
import com.northgate.policy.error.PolicyNotFound;
import com.northgate.policy.model.Agent;
import com.northgate.policy.model.MovementId;
import com.northgate.policy.model.Policy;
import com.northgate.policy.model.PolicyId;
import com.northgate.policy.model.PolicyNumber;
import com.northgate.policy.model.PremiumMovement;
import com.northgate.policy.port.CurrentAgent;
import com.northgate.policy.port.IdempotencyRecord;
import com.northgate.policy.port.IdempotencyRepository;
import com.northgate.policy.repository.PolicyRepository;
import com.northgate.policy.result.CancellationPreview;
import com.northgate.policy.result.Changed;
import com.northgate.quoting.contract.ConvertedQuote;
import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.Money;
import com.northgate.shared.ViolationKind;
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
import org.springframework.dao.DuplicateKeyException;

class CancelPolicyTest {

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
    private final CancelPolicy cancelPolicy = new CancelPolicy(
            new ChangeTransactions(log, policies, keys, agent, CLOCK, MADRID), agent, UUID::randomUUID);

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

    private BusinessRuleViolation rejected(CancelPolicyCommand command) {
        return catchThrowableOfType(BusinessRuleViolation.class, () -> cancelPolicy.cancel(command));
    }

    @Test
    void R04_AC1_cancels_and_answers_with_the_stored_policy() {
        Changed changed = cancelPolicy.cancel(command(KEY, 0));

        assertThat(changed.replayed()).isFalse();
        assertThat(changed.details().policy().revision()).isEqualTo(1);
        assertThat(changed.details().policy()).usingRecursiveComparison().isEqualTo(stored.get(policy.id()));
        assertThat(changed.details().policy().cancelledFrom()).contains(LATER);
        assertThat(changed.details().policy().movements().getLast().recordedBy())
                .isEqualTo(new Agent("agent-b", "Agent B"));
        IdempotencyRecord record = records.get("agent-b" + KEY);
        assertThat(record.operation()).isEqualTo("CANCEL_POLICY");
        assertThat(record.policyId()).isEqualTo(policy.id());
        assertThat(calls).containsExactly("lock", "key", "save");
    }

    @Test
    void R04_AC3_today_is_the_date_in_madrid() {
        var past = new CancelPolicyCommand(policy.id().value(), LocalDate.parse("2026-12-23"), "Shop closed", KEY, 0);

        assertThat(rejected(past).params()).containsEntry("min", "2026-12-24");
    }

    @Test
    void R04_AC6_another_revision_is_rejected_and_stores_nothing() {
        BusinessRuleViolation violation = rejected(command(KEY, 9));
        assertThat(violation).isInstanceOf(PolicyChanged.class);
        assertThat(violation.code()).isEqualTo("POLICY_CHANGED");
        assertThat(violation.kind()).isEqualTo(ViolationKind.STALE);

        assertThat(records).isEmpty();
        assertThat(calls).doesNotContain("save");
    }

    @Test
    void R04_AC6_the_same_key_gives_the_policy_again_also_with_the_old_revision() {
        cancelPolicy.cancel(command(KEY, 0));

        Changed repeated = cancelPolicy.cancel(command(KEY, 0));

        assertThat(repeated.replayed()).isTrue();
        assertThat(repeated.details().policy().movements()).hasSize(2);
    }

    @Test
    void R04_AC6_the_same_key_for_another_date_reason_or_operation_is_rejected() {
        cancelPolicy.cancel(command(KEY, 0));
        UUID id = policy.id().value();

        assertThat(List.of(
                        new CancelPolicyCommand(id, LATER.plusDays(1), "Shop closed", KEY, 1),
                        new CancelPolicyCommand(id, LATER, "Shop sold", KEY, 1)))
                .allSatisfy(other -> assertThat(rejected(other).code()).isEqualTo("IDEMPOTENCY_KEY_REUSED"));
        records.put(
                "agent-b" + KEY,
                new IdempotencyRecord("agent-b", KEY, "ENDORSE_POLICY", "other", policy.id(), Instant.EPOCH));
        assertThat(rejected(command(KEY, 1)).code()).isEqualTo("IDEMPOTENCY_KEY_REUSED");
    }

    @Test
    void R04_AC6_an_unknown_policy_is_not_found() {
        var unknown = new CancelPolicyCommand(UUID.randomUUID(), LATER, "Shop closed", KEY, 0);

        BusinessRuleViolation violation = rejected(unknown);
        assertThat(violation).isInstanceOf(PolicyNotFound.class);
        assertThat(violation.code()).isEqualTo("POLICY_NOT_FOUND");
        assertThat(violation.kind()).isEqualTo(ViolationKind.NOT_FOUND);
    }

    @Test
    void R04_AC6_a_key_that_another_policy_took_meanwhile_is_reused() {
        keyFailure = new DuplicateKeyException("taken");
        beforeKeyFailure = () -> records.put(
                "agent-b" + KEY,
                new IdempotencyRecord("agent-b", KEY, "CANCEL_POLICY", "other", policy.id(), Instant.EPOCH));

        assertThat(rejected(command(KEY, 0)).code()).isEqualTo("IDEMPOTENCY_KEY_REUSED");
    }

    private String line(String rest) {
        return "CANCEL_POLICY key=" + KEY + " policy=" + policy.id().value() + rest;
    }

    private String movementsAfterTheFirst() {
        return " movements="
                + stored.get(policy.id()).movements().stream()
                        .skip(1)
                        .map(movement -> movement.id().value())
                        .toList();
    }

    @Test
    void S15_AC1_a_change_reports_its_policy_and_only_the_movements_that_it_added() {
        cancelPolicy.cancel(command(KEY, 0));

        assertThat(stored.get(policy.id()).movements()).hasSizeGreaterThan(1);
        assertThat(log.lines).containsExactly(line(movementsAfterTheFirst()));
    }

    @Test
    void S15_AC2_a_rejected_change_reports_its_policy_and_code() {
        rejected(command(KEY, 9));

        assertThat(log.lines).containsExactly(line(" POLICY_CHANGED"));
    }

    @Test
    void S15_AC4_a_repeated_change_is_a_replay_without_movements() {
        cancelPolicy.cancel(command(KEY, 0));
        log.lines.clear();

        cancelPolicy.cancel(command(KEY, 0));

        assertThat(log.lines).containsExactly(line(" replayed"));
    }

    @Test
    void S15_AC4_the_second_search_after_a_taken_key_reports_what_it_finds() {
        keyFailure = new DuplicateKeyException("taken");
        beforeKeyFailure = () -> records.put(
                "agent-b" + KEY,
                new IdempotencyRecord("agent-b", KEY, "CANCEL_POLICY", "other", policy.id(), Instant.EPOCH));

        rejected(command(KEY, 0));

        assertThat(log.lines).containsExactly(line(""), line(" IDEMPOTENCY_KEY_REUSED"));
    }

    @Test
    void S15_AC2_a_second_search_that_finds_nothing_names_no_policy() {
        keyFailure = new DuplicateKeyException("something else");

        assertThatThrownBy(() -> cancelPolicy.cancel(command(KEY, 0))).isSameAs(keyFailure);

        assertThat(log.lines).containsExactly(line(""), "CANCEL_POLICY key=" + KEY);
    }

    @Test
    void S23_AC2_a_preview_answers_with_the_money_of_the_cancellation() {
        CancellationPreview preview = previewCancellation.preview(
                new PreviewCancellationCommand(policy.id().value(), LATER, "Shop closed", 0));

        assertThat(preview.effectiveDate()).isEqualTo(LATER);
        // 630.00 x 182 / 365 = 314.136...
        assertThat(preview.daysRemaining()).isEqualTo(182);
        assertThat(preview.daysInTerm()).isEqualTo(365);
        assertThat(preview.lastDayWithCover()).isEqualTo(LocalDate.parse("2027-06-23"));
        assertThat(preview.refund()).isEqualTo(Money.of("-314.14"));
        assertThat(preview.reversals()).isEmpty();
        assertThat(preview.total()).isEqualTo(Money.of("-314.14"));
        assertThatThrownBy(() -> preview.reversals().add(null)).isInstanceOf(UnsupportedOperationException.class);
        assertThat(records).isEmpty();
        assertThat(log.lines).isEmpty();
        assertThat(calls).isEmpty();
        assertThat(stored.get(policy.id()).cancelledFrom()).isEmpty();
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
