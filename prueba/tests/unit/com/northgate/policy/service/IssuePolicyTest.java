package com.northgate.policy.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.northgate.policy.error.PolicyNotFound;
import com.northgate.policy.model.Policy;
import com.northgate.policy.model.PolicyId;
import com.northgate.policy.model.PolicyNumber;
import com.northgate.policy.model.PolicyStatus;
import com.northgate.policy.port.CurrentAgent;
import com.northgate.policy.port.IdempotencyRecord;
import com.northgate.policy.port.IdempotencyRepository;
import com.northgate.policy.repository.PolicyRepository;
import com.northgate.policy.result.Issued;
import com.northgate.policy.result.PolicyDetails;
import com.northgate.quoting.contract.ConvertedQuote;
import com.northgate.quoting.contract.QuoteConversion;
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
import java.util.HashMap;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.dao.DuplicateKeyException;

class IssuePolicyTest {

    private static final ZoneId MADRID = ZoneId.of("Europe/Madrid");
    private static final Clock CLOCK = Clock.fixed(Instant.parse("2026-12-23T23:30:00.123456789Z"), ZoneOffset.UTC);
    private static final UUID QUOTE = UUID.randomUUID();
    private static final UUID KEY = UUID.randomUUID();

    private final Map<PolicyId, Policy> stored = new HashMap<>();
    private final Map<String, IdempotencyRecord> records = new HashMap<>();
    private final InMemoryOperationLog log = new InMemoryOperationLog();
    private long sequence;
    private RuntimeException conversionFailure;
    private Runnable beforeFailure = () -> {};

    private final PolicyRepository policies = new PolicyRepository() {
        @Override
        public Optional<Policy> findById(PolicyId id) {
            return Optional.ofNullable(stored.get(id)).map(IssuePolicyTest::copy);
        }

        @Override
        public Optional<Policy> findForUpdate(PolicyId id) {
            return findById(id);
        }

        @Override
        public void save(Policy policy) {
            assertThat(log.working).as("saved in a transaction of the log").isTrue();
            stored.put(policy.id(), copy(policy));
        }
    };
    private final IdempotencyRepository keys = new IdempotencyRepository() {
        @Override
        public Optional<IdempotencyRecord> find(String agentId, UUID key) {
            return Optional.ofNullable(records.get(agentId + key));
        }

        @Override
        public void save(IdempotencyRecord record) {
            records.put(record.agentId() + record.key(), record);
        }
    };
    private final CurrentAgent agent = new CurrentAgent() {
        @Override
        public String id() {
            return "agent-a";
        }

        @Override
        public String name() {
            return "Agent A";
        }
    };
    private final QuoteConversion quotes = (quoteId, policyId, number) -> {
        if (conversionFailure != null) {
            beforeFailure.run();
            throw conversionFailure;
        }
        var rating =
                new AppliedRating(BigDecimal.ONE, Money.of("1.00"), BigDecimal.ONE, Money.of("150.00"), false, false);
        return new ConvertedQuote(
                quoteId,
                "Night Shop",
                BusinessType.OFFICE,
                Money.of("10000.00"),
                LocalDate.parse("2026-12-24"),
                new RatedPremium(Money.of("150.00"), rating));
    };

    private final IssuePolicy issuePolicy = new IssuePolicy(
            new IssueTransactions(
                    log,
                    quotes,
                    policies,
                    keys,
                    () -> PolicyNumber.of(++sequence),
                    UUID::randomUUID,
                    agent,
                    CLOCK,
                    MADRID),
            agent);

    /** As the database: a policy that is not saved is not there, and nobody changes a stored one from outside. */
    private static Policy copy(Policy policy) {
        var header = new Policy.Header(
                policy.id(),
                policy.number(),
                policy.quoteId(),
                policy.businessName(),
                policy.businessType(),
                policy.term(),
                policy.createdAt());
        return Policy.restore(
                header, policy.cancelledFrom().orElse(null), policy.versions(), policy.movements(), policy.revision());
    }

    private static final class Conflict extends BusinessRuleViolation {
        private Conflict(ViolationKind kind) {
            super("SOMETHING", kind, "Something.", null, Map.of());
        }
    }

    @Test
    void R02_AC1_issues_the_policy_and_stores_the_key() {
        Issued issued = issuePolicy.issue(KEY, QUOTE);

        Policy policy = issued.details().policy();
        assertThat(issued.replayed()).isFalse();
        assertThat(stored.get(policy.id())).usingRecursiveComparison().isEqualTo(policy);
        assertThat(policy.number()).isEqualTo(new PolicyNumber("NC-000001"));
        assertThat(policy.createdAt()).isEqualTo(Instant.parse("2026-12-23T23:30:00.123456Z"));
        assertThat(policy.movements().getFirst().recordedBy().name()).isEqualTo("Agent A");
        // In Madrid it is the 24th, the first day of the term.
        assertThat(issued.details().status()).isEqualTo(PolicyStatus.ACTIVE);
        assertThat(issued.details().inForce()).contains(policy.versions().getFirst());
        IdempotencyRecord record = records.get("agent-a" + KEY);
        assertThat(record.operation()).isEqualTo("ISSUE_POLICY");
        assertThat(record.policyId()).isEqualTo(policy.id());
        assertThat(record.requestHash()).matches("[0-9a-f]{64}");
    }

    @Test
    void R02_AC4_the_same_key_and_quote_return_the_policy_again() {
        Policy first = issuePolicy.issue(KEY, QUOTE).details().policy();

        Issued repeated = issuePolicy.issue(KEY, QUOTE);

        assertThat(repeated.replayed()).isTrue();
        assertThat(repeated.details().policy()).usingRecursiveComparison().isEqualTo(first);
        assertThat(stored).hasSize(1);
        assertThat(sequence).isEqualTo(1);
    }

    @Test
    void R02_AC4_the_same_key_with_another_quote_is_rejected() {
        issuePolicy.issue(KEY, QUOTE);

        BusinessRuleViolation violation =
                catchThrowableOfType(BusinessRuleViolation.class, () -> issuePolicy.issue(KEY, UUID.randomUUID()));

        assertThat(violation.code()).isEqualTo("IDEMPOTENCY_KEY_REUSED");
        assertThat(violation.kind()).isEqualTo(ViolationKind.RULE);
        assertThat(stored).hasSize(1);
    }

    /** As if another request with the same key had committed while this one waited. */
    private void otherRequestWins(RuntimeException failure) {
        issuePolicy.issue(KEY, QUOTE);
        IdempotencyRecord winner = records.remove("agent-a" + KEY);
        conversionFailure = failure;
        beforeFailure = () -> records.put("agent-a" + KEY, winner);
    }

    static Stream<RuntimeException> failuresOfTheOneThatWaited() {
        return Stream.of(new Conflict(ViolationKind.CONFLICT), new DuplicateKeyException("taken"));
    }

    @ParameterizedTest
    @MethodSource("failuresOfTheOneThatWaited")
    void R02_AC4_the_key_of_the_winner_gives_its_policy(RuntimeException failure) {
        otherRequestWins(failure);
        PolicyId winner = stored.keySet().iterator().next();

        Issued issued = issuePolicy.issue(KEY, QUOTE);

        assertThat(issued.replayed()).isTrue();
        assertThat(issued.details().policy().id()).isEqualTo(winner);
    }

    @Test
    void R02_AC3_a_conflict_with_another_key_stays_the_error() {
        conversionFailure = new Conflict(ViolationKind.CONFLICT);

        assertThatThrownBy(() -> issuePolicy.issue(KEY, QUOTE)).isSameAs(conversionFailure);
        assertThat(records).isEmpty();
    }

    @Test
    void R02_AC4_another_rejection_does_not_look_for_the_key_again() {
        otherRequestWins(new Conflict(ViolationKind.RULE));

        assertThatThrownBy(() -> issuePolicy.issue(KEY, QUOTE)).isSameAs(conversionFailure);
    }

    @Test
    void R02_AC4_the_hash_tells_apart_values_that_join_to_the_same_text() {
        assertThat(RequestHash.of("A", "bc")).isNotEqualTo(RequestHash.of("Ab", "c"));
        assertThat(RequestHash.of("A", "b:1:c")).isNotEqualTo(RequestHash.of("A", "b", "c"));
        assertThat(RequestHash.of("A", "b")).isEqualTo(RequestHash.of("A", "b"));
    }

    private String line(String rest) {
        return "ISSUE_POLICY key=" + KEY + " quote=" + rest;
    }

    private static String idsOf(Policy policy) {
        return " policy=" + policy.id().value() + " movements=["
                + policy.movements().getFirst().id().value() + "]";
    }

    @Test
    void S15_AC1_an_issue_reports_its_quote_policy_and_movement() {
        Policy policy = issuePolicy.issue(KEY, QUOTE).details().policy();

        assertThat(log.lines).containsExactly(line(QUOTE + idsOf(policy)));
    }

    @Test
    void S15_AC2_a_rejected_issue_reports_the_quote_and_the_code_and_the_second_search_nothing_more() {
        conversionFailure = new Conflict(ViolationKind.CONFLICT);

        assertThatThrownBy(() -> issuePolicy.issue(KEY, QUOTE)).isSameAs(conversionFailure);

        assertThat(log.lines).containsExactly(line(QUOTE + " SOMETHING"), line(QUOTE.toString()));
    }

    @Test
    void S15_AC4_a_repeated_key_reports_the_policy_without_movements() {
        Policy policy = issuePolicy.issue(KEY, QUOTE).details().policy();
        log.lines.clear();

        issuePolicy.issue(KEY, QUOTE);

        assertThat(log.lines)
                .containsExactly(line(QUOTE + " policy=" + policy.id().value() + " replayed"));
    }

    @Test
    void S15_AC4_after_a_conflict_the_winner_is_reported_by_a_second_transaction() {
        otherRequestWins(new Conflict(ViolationKind.CONFLICT));
        PolicyId winner = stored.keySet().iterator().next();
        log.lines.clear();

        issuePolicy.issue(KEY, QUOTE);

        assertThat(log.lines)
                .containsExactly(line(QUOTE + " SOMETHING"), line(QUOTE + " policy=" + winner.value() + " replayed"));
    }

    @Test
    void R02_AC1_a_policy_is_read_with_its_status_of_today() {
        PolicyId id = issuePolicy.issue(KEY, QUOTE).details().policy().id();
        var later = Clock.fixed(Instant.parse("2028-01-01T00:00:00Z"), ZoneOffset.UTC);

        PolicyDetails details = new GetPolicy(policies, later, MADRID).byId(id.value());

        assertThat(details.status()).isEqualTo(PolicyStatus.EXPIRED);
        assertThat(details.inForce()).isEmpty();
        assertThatThrownBy(() -> new GetPolicy(policies, later, MADRID).byId(UUID.randomUUID()))
                .isInstanceOf(PolicyNotFound.class);
    }
}
