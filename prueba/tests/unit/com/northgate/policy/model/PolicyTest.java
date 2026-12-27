package com.northgate.policy.model;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.northgate.policy.error.PolicyNotFound;
import com.northgate.quoting.contract.ConvertedQuote;
import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.Money;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class PolicyTest {

    private static final LocalDate START = LocalDate.parse("2026-12-23");
    private static final Instant NOW = Instant.parse("2026-12-23T09:15:30.123456Z");
    private static final Agent AGENT = new Agent("agent-a", "Agent A");
    private static final RatedPremium PREMIUM = new RatedPremium(
            Money.of("630.00"),
            new AppliedRating(
                    new BigDecimal("2.10"),
                    Money.of("500000.00"),
                    new BigDecimal("1.10"),
                    Money.of("150.00"),
                    false,
                    false));
    private static final ConvertedQuote QUOTE = new ConvertedQuote(
            UUID.randomUUID(), "First Shop", BusinessType.RETAIL_SHOP, Money.of("300000.00"), START, PREMIUM);
    private static final PolicyId ID = new PolicyId(UUID.randomUUID());
    private static final MovementId MOVEMENT = new MovementId(UUID.randomUUID());

    private static Policy issued() {
        return Policy.issueFrom(ID, PolicyNumber.of(1), QUOTE, AGENT, NOW, () -> MOVEMENT);
    }

    private static Policy stored(LocalDate cancelledFrom, List<PolicyVersion> versions) {
        Policy issued = issued();
        return Policy.restore(
                new Policy.Header(
                        ID,
                        issued.number(),
                        issued.quoteId(),
                        issued.businessName(),
                        issued.businessType(),
                        issued.term(),
                        NOW),
                cancelledFrom,
                versions,
                issued.movements(),
                3);
    }

    @Test
    void R02_AC1_a_new_policy_has_the_values_of_its_quote_and_a_term_from_its_start_date() {
        Policy policy = issued();

        assertThat(policy.id()).isEqualTo(ID);
        assertThat(policy.number()).isEqualTo(new PolicyNumber("NC-000001"));
        assertThat(policy.quoteId()).isEqualTo(QUOTE.quoteId());
        assertThat(policy.businessName()).isEqualTo("First Shop");
        assertThat(policy.businessType()).isEqualTo(BusinessType.RETAIL_SHOP);
        assertThat(policy.term()).isEqualTo(Term.startingOn(START));
        assertThat(policy.createdAt()).isEqualTo(NOW);
        assertThat(policy.cancelledFrom()).isEmpty();
        assertThat(policy.revision()).isZero();
        assertThat(policy.versions())
                .containsExactly(new PolicyVersion(1, Money.of("300000.00"), PREMIUM, START, false));
    }

    @Test
    void R02_AC1_a_new_policy_records_its_issue_as_a_movement_of_the_term_start() {
        ConvertedQuote later = new ConvertedQuote(
                QUOTE.quoteId(),
                "First Shop",
                BusinessType.RETAIL_SHOP,
                Money.of("300000.00"),
                START.plusDays(9),
                PREMIUM);

        Policy policy = Policy.issueFrom(ID, PolicyNumber.of(1), later, AGENT, NOW, () -> MOVEMENT);

        assertThat(policy.movements())
                .containsExactly(new PremiumMovement(
                        MOVEMENT,
                        MovementType.ISSUE,
                        START.plusDays(9),
                        Money.of("630.00"),
                        "Issued from quote " + QUOTE.quoteId(),
                        AGENT,
                        NOW));
    }

    @ParameterizedTest
    @CsvSource({"1, NC-000001", "999999, NC-999999", "1234567, NC-1234567"})
    void R02_AC1_a_number_has_at_least_six_digits(long sequence, String number) {
        assertThat(PolicyNumber.of(sequence).value()).isEqualTo(number);
    }

    @ParameterizedTest
    @CsvSource({"2026-12-22, ACTIVE", "2027-12-22, ACTIVE", "2027-12-23, EXPIRED"})
    void R02_AC1_a_policy_expires_after_the_last_day_of_its_term(LocalDate today, PolicyStatus status) {
        assertThat(issued().status(today)).isEqualTo(status);
    }

    @ParameterizedTest
    @CsvSource({"2026-12-23", "2027-12-23"})
    void R02_AC1_a_cancelled_policy_is_cancelled_also_after_its_term(LocalDate today) {
        Policy policy = stored(START.plusDays(10), issued().versions());

        assertThat(policy.status(today)).isEqualTo(PolicyStatus.CANCELLED);
        assertThat(policy.cancelledFrom()).contains(START.plusDays(10));
        assertThat(policy.revision()).isEqualTo(3);
    }

    @ParameterizedTest
    @CsvSource({"2026-12-22, false", "2026-12-23, true", "2027-12-22, true", "2027-12-23, false"})
    void R02_AC1_a_version_is_in_force_only_during_the_term(LocalDate date, boolean inForce) {
        assertThat(issued().versionInForceOn(date).isPresent()).isEqualTo(inForce);
    }

    @Test
    void R02_AC1_no_version_is_in_force_from_the_cancellation_date() {
        Policy policy = stored(START.plusDays(10), issued().versions());

        assertThat(policy.versionInForceOn(START.plusDays(9))).isPresent();
        assertThat(policy.versionInForceOn(START.plusDays(10))).isEmpty();
    }

    @Test
    void R02_AC1_the_version_in_force_is_the_latest_that_has_taken_effect() {
        var first = new PolicyVersion(1, Money.of("300000.00"), PREMIUM, START, false);
        var second = new PolicyVersion(2, Money.of("400000.00"), PREMIUM, START.plusDays(5), false);
        var third = new PolicyVersion(3, Money.of("500000.00"), PREMIUM, START.plusDays(5), false);
        Policy policy = stored(null, List.of(first, second, third));

        assertThat(policy.versionInForceOn(START.plusDays(4))).contains(first);
        assertThat(policy.versionInForceOn(START.plusDays(5))).contains(third);
    }

    @Test
    void R02_AC1_the_versions_and_movements_cannot_be_changed_from_outside() {
        var versions = new ArrayList<>(issued().versions());
        Policy policy = stored(null, versions);

        versions.clear();

        assertThat(policy.versions()).hasSize(1);
        assertThatThrownBy(() -> policy.versions().clear()).isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(() -> policy.movements().clear()).isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(() -> issued().movements().clear()).isInstanceOf(UnsupportedOperationException.class);
    }

    @Test
    void R02_AC1_an_unknown_policy_is_not_found() {
        var error = new PolicyNotFound();

        assertThat(error.code()).isEqualTo("POLICY_NOT_FOUND");
        assertThat(error.kind()).isEqualTo(com.northgate.shared.ViolationKind.NOT_FOUND);
    }
}
