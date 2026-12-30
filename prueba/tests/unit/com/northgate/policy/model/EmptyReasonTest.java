package com.northgate.policy.model;

import com.northgate.shared.Agent;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.northgate.quoting.contract.ConvertedQuote;
import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.Money;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;

/** Every premium movement has a reason (NFR1). */
class EmptyReasonTest {

    private static final LocalDate TODAY = LocalDate.parse("2026-12-23");
    private static final LocalDate LATER = LocalDate.parse("2027-06-24");
    private static final Instant NOW = Instant.parse("2027-01-01T09:15:30Z");
    private static final Agent AGENT = new Agent("agent-a", "Agent A");
    private static final Supplier<MovementId> IDS = () -> new MovementId(UUID.randomUUID());

    private static RatedPremium premium(String annual) {
        return new RatedPremium(
                Money.of(annual),
                new AppliedRating(
                        new BigDecimal("2.10"),
                        Money.of("500000.00"),
                        new BigDecimal("1.10"),
                        Money.of("150.00"),
                        false,
                        false));
    }

    private static Policy issued() {
        var quote = new ConvertedQuote(
                UUID.randomUUID(),
                "First Shop",
                BusinessType.RETAIL_SHOP,
                Money.of("300000.00"),
                TODAY,
                premium("630.00"));
        return Policy.issueFrom(new PolicyId(UUID.randomUUID()), PolicyNumber.of(1), quote, AGENT, NOW, IDS);
    }

    private static void endorse(Policy policy, String reason) {
        policy.endorse(
                Money.of("600000.00"), LATER, reason, AGENT, NOW, TODAY, IDS, (type, value) -> premium("1386.00"));
    }

    private static void assertUnchanged(Policy policy, List<PolicyVersion> versions, List<PremiumMovement> movements) {
        assertThat(policy.versions()).isEqualTo(versions);
        assertThat(policy.movements()).isEqualTo(movements);
        assertThat(policy.cancelledFrom()).isEmpty();
        assertThat(policy.status(TODAY)).isEqualTo(PolicyStatus.ACTIVE);
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "  "})
    void S40_AC1_an_endorsement_without_a_reason_changes_nothing(String reason) {
        Policy policy = issued();
        var versions = policy.versions();
        var movements = policy.movements();

        assertThatThrownBy(() -> endorse(policy, reason)).isInstanceOf(IllegalArgumentException.class);

        assertUnchanged(policy, versions, movements);
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "  "})
    void S40_AC1_a_cancellation_without_a_reason_reverses_nothing_and_changes_nothing(String reason) {
        Policy policy = issued();
        endorse(policy, "New stock");
        var versions = policy.versions();
        var movements = policy.movements();

        assertThatThrownBy(() -> policy.cancel(LATER.minusDays(10), reason, AGENT, NOW, TODAY, IDS))
                .isInstanceOf(IllegalArgumentException.class);

        assertUnchanged(policy, versions, movements);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "  "})
    void S40_AC1_a_stored_policy_with_an_empty_reason_is_read(String reason) {
        Policy issued = issued();
        var movement =
                new PremiumMovement(IDS.get(), MovementType.ISSUE, TODAY, Money.of("630.00"), reason, AGENT, NOW);
        var header = new Policy.Header(
                issued.id(),
                issued.number(),
                issued.quoteId(),
                issued.businessName(),
                issued.businessType(),
                issued.term(),
                NOW);

        Policy stored = Policy.restore(header, null, issued.versions(), List.of(movement), 1);

        assertThat(stored.movements()).containsExactly(movement);
    }
}
