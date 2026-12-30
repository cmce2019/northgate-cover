package com.northgate.policy.model;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.northgate.quoting.contract.ConvertedQuote;
import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.PremiumRating;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.Agent;
import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.Money;
import com.northgate.shared.ViolationKind;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class EndorsementTest {
    private static final LocalDate TODAY = LocalDate.parse("2026-12-23");
    private static final LocalDate LATER = LocalDate.parse("2027-06-24");
    private static final Instant NOW = Instant.parse("2027-01-01T09:15:30.123456Z");
    private static final Agent ISSUER = new Agent("agent-a", "Agent A");
    private static final Agent AUTHOR = new Agent("agent-b", "Agent B");
    private static final MovementId ISSUE_ID = new MovementId(UUID.randomUUID());
    private static final MovementId NEXT_ID = new MovementId(UUID.randomUUID());

    /** A rating that must not be asked: an earlier rule rejects the change. */
    private static final PremiumRating UNUSED = (type, value) -> {
        throw new AssertionError("Rated too early");
    };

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

    private static PremiumRating rating(String annual) {
        return (type, value) -> premium(annual);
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
                new PolicyId(UUID.randomUUID()), PolicyNumber.of(1), quote, ISSUER, NOW, () -> ISSUE_ID);
    }

    private static Policy policy() {
        return issued(TODAY, "300000.00", "630.00");
    }

    private static final Supplier<MovementId> IDS = () -> NEXT_ID;

    private static void endorse(Policy policy, String value, LocalDate date, LocalDate today, PremiumRating rating) {
        policy.endorse(Money.of(value), date, "New stock", AUTHOR, NOW, today, IDS, rating);
    }

    private static BusinessRuleViolation rejected(
            Policy policy, String value, LocalDate date, LocalDate today, PremiumRating rating) {
        int versions = policy.versions().size();
        BusinessRuleViolation violation =
                catchThrowableOfType(BusinessRuleViolation.class, () -> endorse(policy, value, date, today, rating));
        assertThat(violation).isNotNull();
        assertThat(policy.versions()).hasSize(versions);
        assertThat(policy.movements()).hasSize(versions);
        return violation;
    }

    /** The old premium is the stored one: the rating gives only the new one. */
    @ParameterizedTest
    @CsvSource({
        "2026-12-23, 600000.00, 1386.00, 300000.00, 630.00, 2027-06-24, -376.96",
        "2026-12-23, 10000.00, 150.00, 20000.00, 150.00, 2027-06-24, 0.00",
        "2026-12-23, 300000.00, 1020.00, 500004.00, 1870.01, 2026-12-24, 847.68",
        "2026-12-23, 300000.00, 630.00, 600000.00, 1386.00, 2026-12-23, 756.00",
        "2026-12-23, 300000.00, 630.00, 600000.00, 1386.00, 2027-12-22, 2.07",
        "2026-12-23, 300000.00, 630.00, 600000.00, 1386.00, 2027-03-01, 615.16",
        "2026-12-23, 300000.00, 630.00, 600000.00, 1386.00, 2026-12-24, 753.93",
        "2026-12-23, 300000.00, 630.00, 10000.00, 150.00, 2026-12-23, -480.00",
        "2026-12-23, 300000.00, 630.00, 2000000.00, 4620.00, 2026-12-23, 3990.00",
        "2027-01-10, 300000.00, 630.00, 600000.00, 1386.00, 2027-01-10, 756.00"
    })
    void R03_AC2_the_movement_is_the_difference_for_the_days_left(
            LocalDate start,
            String from,
            String oldPremium,
            String to,
            String newPremium,
            LocalDate date,
            String amount) {
        Policy policy = issued(start, from, oldPremium);

        endorse(policy, to, date, TODAY, rating(newPremium));

        assertThat(policy.movements().getLast().amount()).isEqualTo(Money.of(amount));
    }

    @ParameterizedTest
    @CsvSource({
        "2026-12-23, 2026-12-23, 2026-12-22, 2026-12-23, 2027-12-22",
        "2026-12-23, 2026-12-23, 2027-12-23, 2026-12-23, 2027-12-22",
        "2026-12-23, 2027-03-01, 2027-02-28, 2027-03-01, 2027-12-22",
        "2027-01-10, 2026-12-23, 2027-01-09, 2027-01-10, 2028-01-09",
        "2026-12-23, 2026-12-24, 2026-12-23, 2026-12-24, 2027-12-22"
    })
    void R03_AC3_a_date_before_today_or_outside_the_term_is_rejected(
            LocalDate start, LocalDate today, LocalDate date, String min, String max) {
        BusinessRuleViolation violation =
                rejected(issued(start, "300000.00", "630.00"), "600000.00", date, today, UNUSED);

        assertThat(violation.code()).isEqualTo("EFFECTIVE_DATE_OUT_OF_RANGE");
        assertThat(violation.kind()).isEqualTo(ViolationKind.RULE);
        assertThat(violation.field()).contains("effectiveDate");
        assertThat(violation.params()).isEqualTo(Map.of("min", min, "max", max));
    }

    /**
     * 600,000 is scheduled from 2027-06-24. The amounts that are added, then those of a cancellation from 2027-03-01:
     * nothing is reversed twice, and each reversal has the amount of its own endorsement.
     */
    @ParameterizedTest
    @CsvSource({
        "2027-06-06, 600000.00, false;true;false, 2027-06-24 -376.96;2027-06-06 414.25,"
                + " 2027-06-06 -414.25;2027-03-01 -512.63",
        "2026-12-23, 300000.00, false;true, 2027-06-24 -376.96, 2027-03-01 -512.63"
    })
    void R03_AC5_an_earlier_change_first_takes_back_the_scheduled_ones(
            LocalDate date, String value, String reversed, String added, String cancelled) {
        Policy policy = policy();
        endorse(policy, "600000.00", LATER, TODAY, rating("1386.00"));

        endorse(policy, value, date, TODAY, rating("1386.00"));

        assertThat(policy.versions().stream().map(PolicyVersion::reversed).map(String::valueOf))
                .containsExactly(reversed.split(";"));
        assertThat(movements(policy, 2)).containsExactly(added.split(";"));
        int saved = policy.movements().size();
        policy.cancel(LocalDate.parse("2027-03-01"), "Shop closed", AUTHOR, NOW, TODAY, IDS);
        assertThat(movements(policy, saved)).containsExactly(cancelled.split(";"));
    }

    private static List<String> movements(Policy policy, int from) {
        return policy.movements().stream()
                .skip(from)
                .map(movement -> movement.effectiveDate() + " " + movement.amount())
                .toList();
    }

    @ParameterizedTest
    @CsvSource({"300000", "300000.00"})
    void R03_AC6_the_value_of_that_date_is_unchanged(String value) {
        BusinessRuleViolation violation = rejected(policy(), value, TODAY, TODAY, UNUSED);

        assertThat(violation.code()).isEqualTo("INSURED_VALUE_UNCHANGED");
        assertThat(violation.kind()).isEqualTo(ViolationKind.RULE);
        assertThat(violation.field()).contains("insuredValue");
        assertThat(violation.params()).isEmpty();
    }
}
