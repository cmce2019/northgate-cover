package com.northgate.policy.model;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.northgate.policy.error.PolicyCancelled;
import com.northgate.quoting.contract.ConvertedQuote;
import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.Money;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class CancellationTest {

    private static final LocalDate TODAY = LocalDate.parse("2026-12-23");
    private static final LocalDate JUNE_6 = LocalDate.parse("2027-06-06");
    private static final LocalDate JUNE_24 = LocalDate.parse("2027-06-24");
    private static final LocalDate SEPTEMBER = LocalDate.parse("2027-09-14");
    private static final LocalDate AFTER_TERM = LocalDate.parse("2027-12-23");
    private static final Instant NOW = Instant.parse("2027-01-01T09:15:30.123456Z");
    private static final Agent AUTHOR = new Agent("agent-b", "Agent B");
    private static final Supplier<MovementId> IDS = () -> new MovementId(UUID.randomUUID());

    private static RatedPremium premium(String annual) {
        return new RatedPremium(
                Money.of(annual),
                new AppliedRating(
                        new BigDecimal("9.99"),
                        Money.of("500000.00"),
                        new BigDecimal("1.10"),
                        Money.of("150.00"),
                        false,
                        false));
    }

    private static Policy issued(LocalDate start, String insuredValue, String annual) {
        var quote = new ConvertedQuote(
                UUID.randomUUID(),
                "First Shop",
                BusinessType.RETAIL_SHOP,
                Money.of(insuredValue),
                start,
                premium(annual));
        return Policy.issueFrom(
                new PolicyId(UUID.randomUUID()), PolicyNumber.of(1), quote, new Agent("agent-a", "Agent A"), NOW, IDS);
    }

    /** P of the story. */
    private static Policy policy() {
        return issued(TODAY, "300000.00", "630.00");
    }

    private static void endorse(Policy policy, String value, String annual, LocalDate date) {
        policy.endorse(Money.of(value), date, "New stock", AUTHOR, NOW, TODAY, IDS, (type, insured) -> premium(annual));
    }

    /** P after R03_AC1. */
    private static Policy endorsed() {
        Policy policy = policy();
        endorse(policy, "600000.00", "1386.00", JUNE_24);
        return policy;
    }

    private static Policy endorsedTwice() {
        Policy policy = endorsed();
        endorse(policy, "300000.00", "630.00", SEPTEMBER);
        return policy;
    }

    private static void cancel(Policy policy, LocalDate date, LocalDate today) {
        policy.cancel(date, "Shop closed", AUTHOR, NOW, today, IDS);
    }

    private static List<String> added(Policy policy, int old) {
        return policy.movements().stream()
                .skip(old)
                .map(movement -> movement.type() + " " + movement.effectiveDate() + " " + movement.amount())
                .toList();
    }

    private static Money sum(Policy policy) {
        return policy.movements().stream().map(PremiumMovement::amount).reduce(Money.of("0.00"), Money::plus);
    }

    private static List<Boolean> reversed(Policy policy) {
        return policy.versions().stream().map(PolicyVersion::reversed).toList();
    }

    private static BusinessRuleViolation rejected(Policy policy, LocalDate date, LocalDate today) {
        var versions = policy.versions();
        var movements = policy.movements();
        var cancelledFrom = policy.cancelledFrom();
        BusinessRuleViolation violation =
                catchThrowableOfType(BusinessRuleViolation.class, () -> cancel(policy, date, today));
        assertThat(violation).isNotNull();
        assertThat(policy.versions()).isEqualTo(versions);
        assertThat(policy.movements()).isEqualTo(movements);
        assertThat(policy.cancelledFrom()).isEqualTo(cancelledFrom);
        return violation;
    }

    @Test
    void R04_AC1_adds_the_refund_and_sets_the_date() {
        Policy policy = endorsed();
        var id = new MovementId(UUID.randomUUID());

        policy.cancel(SEPTEMBER, "Shop closed", AUTHOR, NOW, TODAY, () -> id);

        assertThat(policy.status(TODAY)).isEqualTo(PolicyStatus.CANCELLED);
        assertThat(policy.cancelledFrom()).contains(SEPTEMBER);
        assertThat(policy.movements())
                .hasSize(3)
                .last()
                .isEqualTo(new PremiumMovement(
                        id, MovementType.CANCELLATION, SEPTEMBER, Money.of("-379.73"), "Shop closed", AUTHOR, NOW));
        assertThat(reversed(policy)).containsExactly(false, false);
    }

    @ParameterizedTest
    @CsvSource({
        "2026-12-23, 2026-12-23, -630.00",
        "2026-12-23, 2027-12-22, -1.73",
        "2027-01-10, 2027-01-10, -630.00",
        "2027-03-01, 2028-02-29, -1.72",
        "2027-03-01, 2027-03-01, -630.00"
    })
    void R04_AC2_refunds_the_days_left(LocalDate start, LocalDate date, String amount) {
        Policy policy = issued(start, "300000.00", "630.00");

        cancel(policy, date, TODAY);

        assertThat(policy.movements().getLast().amount()).isEqualTo(Money.of(amount));
    }

    @ParameterizedTest
    @CsvSource({
        "2026-12-23, 2026-12-23, 2026-12-22, 2026-12-23, 2027-12-22",
        "2026-12-23, 2026-12-23, 2027-12-23, 2026-12-23, 2027-12-22",
        "2026-12-23, 2027-03-01, 2027-02-28, 2027-03-01, 2027-12-22",
        "2027-01-10, 2026-12-23, 2027-01-09, 2027-01-10, 2028-01-09"
    })
    void R04_AC3_a_date_before_today_or_outside_the_term_is_rejected(
            LocalDate start, LocalDate today, LocalDate date, String min, String max) {
        BusinessRuleViolation violation = rejected(issued(start, "300000.00", "630.00"), date, today);

        assertThat(violation.code()).isEqualTo("EFFECTIVE_DATE_OUT_OF_RANGE");
        assertThat(violation.params()).isEqualTo(Map.of("min", min, "max", max));
    }

    @Test
    void R04_AC3_a_date_before_the_latest_endorsement_is_accepted() {
        Policy policy = endorsed();

        cancel(policy, JUNE_24.minusDays(1), TODAY);

        assertThat(policy.cancelledFrom()).contains(JUNE_24.minusDays(1));
    }

    @Test
    void R04_AC4_a_cancelled_policy_cannot_be_changed_whatever_the_date() {
        Policy policy = policy();
        cancel(policy, SEPTEMBER, TODAY);

        assertThat(rejected(policy, TODAY.minusDays(1), AFTER_TERM).code()).isEqualTo("POLICY_CANCELLED");
        assertThatThrownBy(() -> endorse(policy, "300000.00", "630.00", TODAY)).isInstanceOf(PolicyCancelled.class);
    }

    @Test
    void R04_AC5_the_premium_stays_until_the_day_before() {
        Policy policy = endorsed();

        cancel(policy, SEPTEMBER, TODAY);

        assertThat(policy.versionInForceOn(TODAY)).contains(policy.versions().getFirst());
        assertThat(policy.versionInForceOn(SEPTEMBER.minusDays(1)))
                .contains(policy.versions().getLast());
        assertThat(policy.versionInForceOn(SEPTEMBER)).isEmpty();
        assertThat(policy.status(AFTER_TERM)).isEqualTo(PolicyStatus.CANCELLED);
    }

    @Test
    void R04_AC6_an_expired_policy_is_rejected_whatever_the_date() {
        assertThat(rejected(policy(), TODAY.minusDays(1), AFTER_TERM).code()).isEqualTo("POLICY_EXPIRED");
    }

    @Test
    void R04_AC7_reverses_the_later_endorsement_and_then_refunds() {
        Policy policy = endorsed();
        List<PremiumMovement> before = policy.movements();

        cancel(policy, JUNE_6, TODAY);

        assertThat(policy.movements().subList(0, 2)).isEqualTo(before);
        assertThat(added(policy, 2))
                .containsExactly("ENDORSEMENT 2027-06-24 -376.96", "CANCELLATION 2027-06-06 -345.21");
        assertThat(policy.movements().get(2).reason())
                .isEqualTo("Reversal of the endorsement from 2027-06-24 (version 2): Shop closed");
        assertThat(policy.movements())
                .allSatisfy(movement -> assertThat(movement.recordedAt()).isEqualTo(NOW));
        assertThat(policy.movements().subList(2, 4))
                .allSatisfy(movement -> assertThat(movement.recordedBy()).isEqualTo(AUTHOR));
        assertThat(reversed(policy)).containsExactly(false, true);
        assertThat(policy.versionInForceOn(JUNE_6.minusDays(1)))
                .contains(policy.versions().getFirst());
        assertThat(sum(policy)).isEqualTo(Money.of("284.79"));
    }

    @Test
    void R04_AC8_reverses_two_endorsements_newest_first() {
        Policy policy = endorsedTwice();

        cancel(policy, JUNE_6, TODAY);

        assertThat(added(policy, 3))
                .containsExactly(
                        "ENDORSEMENT 2027-09-14 207.12",
                        "ENDORSEMENT 2027-06-24 -376.96",
                        "CANCELLATION 2027-06-06 -345.21");
        assertThat(reversed(policy)).containsExactly(false, true, true);
        assertThat(sum(policy)).isEqualTo(Money.of("284.79"));
    }

    @Test
    void R04_AC8_an_endorsement_on_the_date_is_not_reversed() {
        Policy policy = endorsedTwice();

        cancel(policy, JUNE_24, TODAY);

        assertThat(added(policy, 3))
                .containsExactly("ENDORSEMENT 2027-09-14 207.12", "CANCELLATION 2027-06-24 -691.10");
        assertThat(reversed(policy)).containsExactly(false, false, true);
        assertThat(sum(policy)).isEqualTo(Money.of("315.86"));
    }

    @Test
    void R04_AC8_reverses_two_endorsements_of_the_same_day_with_their_own_amounts() {
        Policy policy = endorsed();
        endorse(policy, "700000.00", "1617.00", JUNE_24);

        cancel(policy, JUNE_6, TODAY);

        assertThat(added(policy, 1))
                .containsExactly(
                        "ENDORSEMENT 2027-06-24 376.96",
                        "ENDORSEMENT 2027-06-24 115.18",
                        "ENDORSEMENT 2027-06-24 -115.18",
                        "ENDORSEMENT 2027-06-24 -376.96",
                        "CANCELLATION 2027-06-06 -345.21");
    }

    @Test
    void R04_AC8_an_endorsement_of_nothing_is_reversed_too() {
        Policy policy = issued(TODAY, "20000.00", "150.00");
        endorse(policy, "10000.00", "150.00", JUNE_24);

        cancel(policy, JUNE_6, TODAY);

        assertThat(added(policy, 2)).containsExactly("ENDORSEMENT 2027-06-24 0.00", "CANCELLATION 2027-06-06 -82.19");
    }

    @Test
    void R04_AC9_the_versions_and_movements_of_a_cancelled_policy_cannot_be_changed_from_outside() {
        Policy policy = endorsed();
        cancel(policy, JUNE_6, TODAY);
        List<PolicyVersion> versions = policy.versions();
        List<PremiumMovement> movements = policy.movements();

        assertThatThrownBy(versions::clear).isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(movements::clear).isInstanceOf(UnsupportedOperationException.class);
    }
}
