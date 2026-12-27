package com.northgate.acceptance.policy;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.northgate.policy.model.Agent;
import com.northgate.policy.model.MovementId;
import com.northgate.policy.model.MovementType;
import com.northgate.policy.model.Policy;
import com.northgate.policy.model.PolicyId;
import com.northgate.policy.model.PolicyNumber;
import com.northgate.policy.model.PolicyStatus;
import com.northgate.policy.model.PolicyVersion;
import com.northgate.policy.model.PremiumMovement;
import com.northgate.policy.model.Term;
import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.Money;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;

/**
 * The rule of the domain, called without the API: the API refuses such a text before, so no request can show whether the domain has it.
 * Each test ends with the same change with a reason, which must work.
 */
class ChangeWithoutReasonAcceptanceTest {

    private static final LocalDate TODAY = LocalDate.parse("2026-12-23");
    private static final Instant NOW = Instant.parse("2026-12-23T09:15:30Z");
    private static final Agent ALBA = new Agent("agent-a", "Alba Marsh");

    /** Everything of a policy that a change can touch. */
    private record State(PolicyStatus status, Optional<LocalDate> cancelledFrom, List<PolicyVersion> versions, List<PremiumMovement> movements,
            long revision) {

        static State of(Policy policy) {
            return new State(policy.status(TODAY), policy.cancelledFrom(), policy.versions(), policy.movements(), policy.revision());
        }
    }

    private static RatedPremium premium(String amount, boolean loading) {
        return new RatedPremium(Money.of(amount), new AppliedRating(
                new BigDecimal("2.10"), Money.of("500000.00"), new BigDecimal("1.10"), Money.of("150.00"), loading, false));
    }

    private static PremiumMovement movement(MovementType type, String date, String amount) {
        return new PremiumMovement(newMovement(), type, LocalDate.parse(date), Money.of(amount), "Stored reason", ALBA, NOW);
    }

    private static MovementId newMovement() {
        return new MovementId(UUID.randomUUID());
    }

    /** For 2027: 300,000.00 with 630.00, and from 3 July 600,000.00 with 1,386.00. */
    private static Policy endorsedPolicy() {
        var header = new Policy.Header(new PolicyId(UUID.randomUUID()), new PolicyNumber("NC-900001"), UUID.randomUUID(), "Corner Shop",
                BusinessType.RETAIL_SHOP, new Term(LocalDate.parse("2027-01-01"), LocalDate.parse("2027-12-31")), NOW);
        return Policy.restore(header, null,
                List.of(new PolicyVersion(1, Money.of("300000.00"), premium("630.00", false), LocalDate.parse("2027-01-01"), false),
                        new PolicyVersion(2, Money.of("600000.00"), premium("1386.00", true), LocalDate.parse("2027-07-03"), false)),
                List.of(movement(MovementType.ISSUE, "2027-01-01", "630.00"), movement(MovementType.ENDORSEMENT, "2027-07-03", "376.96")), 1);
    }

    private static void endorse(Policy policy, String reason) {
        policy.endorse(Money.of("700000.00"), LocalDate.parse("2027-10-01"), reason, ALBA, NOW, TODAY, ChangeWithoutReasonAcceptanceTest::newMovement,
                (type, value) -> premium("1617.00", true));
    }

    private static List<String> movementsOf(Policy policy) {
        return policy.movements().stream().map(movement -> movement.type() + " " + movement.effectiveDate() + " " + movement.amount().amount())
                .toList();
    }

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "  "})
    void S40_AC1_the_domain_endorses_no_policy_without_a_reason(String reason) {
        Policy policy = endorsedPolicy();
        State before = State.of(policy);

        assertThatThrownBy(() -> endorse(policy, reason)).isInstanceOf(IllegalArgumentException.class);

        assertThat(State.of(policy)).isEqualTo(before);

        endorse(policy, "New stock");
        // 231.00 more a year, for 92 of 365 days.
        assertThat(movementsOf(policy))
                .containsExactly("ISSUE 2027-01-01 630.00", "ENDORSEMENT 2027-07-03 376.96", "ENDORSEMENT 2027-10-01 58.22");
        assertThat(policy.versions()).hasSize(3);
    }

    /** Before the endorsement of 3 July, which a cancellation reverses first: a check that comes later would leave it reversed. */
    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "  "})
    void S40_AC1_the_domain_cancels_no_policy_without_a_reason_and_reverses_no_endorsement(String reason) {
        Policy policy = endorsedPolicy();
        State before = State.of(policy);
        LocalDate date = LocalDate.parse("2027-03-01");

        assertThatThrownBy(() -> policy.cancel(date, reason, ALBA, NOW, TODAY, ChangeWithoutReasonAcceptanceTest::newMovement))
                .isInstanceOf(IllegalArgumentException.class);

        assertThat(State.of(policy)).isEqualTo(before);

        policy.cancel(date, "Shop closed", ALBA, NOW, TODAY, ChangeWithoutReasonAcceptanceTest::newMovement);
        // 630.00 a year, for 306 of 365 days.
        assertThat(movementsOf(policy)).containsExactly("ISSUE 2027-01-01 630.00", "ENDORSEMENT 2027-07-03 376.96",
                "ENDORSEMENT 2027-07-03 -376.96", "CANCELLATION 2027-03-01 -528.16");
        assertThat(policy.versions()).extracting(PolicyVersion::reversed).containsExactly(false, true);
        assertThat(policy.status(TODAY)).isEqualTo(PolicyStatus.CANCELLED);
    }
}
