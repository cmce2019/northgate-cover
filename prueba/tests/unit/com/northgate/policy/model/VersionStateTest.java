package com.northgate.policy.model;

import com.northgate.shared.Agent;

import static com.northgate.policy.model.VersionState.IN_FORCE;
import static com.northgate.policy.model.VersionState.NOT_IN_FORCE;
import static com.northgate.policy.model.VersionState.REVERSED;
import static com.northgate.policy.model.VersionState.SCHEDULED;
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
import java.util.Arrays;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** The table "States" of S05. */
class VersionStateTest {

    private static final LocalDate TODAY = LocalDate.parse("2026-12-23");
    private static final LocalDate JUNE_24 = LocalDate.parse("2027-06-24");
    private static final Instant NOW = Instant.parse("2026-12-23T09:15:30Z");
    private static final Agent AUTHOR = new Agent("agent-a", "Agent A");
    private static final Supplier<MovementId> IDS = () -> new MovementId(UUID.randomUUID());

    /** Versions 2 and 3 are changes to 600,000.00 and then to 700,000.00. An empty date: there is no such change. */
    @ParameterizedTest
    @CsvSource(delimiter = '|', textBlock = """
            # Term start | Version 2  | Version 3  | Cancelled  | Today      | States
            2026-12-23   | 2027-06-24 |            |            | 2026-12-23 | IN_FORCE SCHEDULED
            2026-12-23   | 2027-06-24 |            |            | 2027-06-23 | IN_FORCE SCHEDULED
            2026-12-23   | 2027-06-24 |            |            | 2027-06-24 | NOT_IN_FORCE IN_FORCE
            2026-12-23   | 2027-06-24 |            |            | 2027-12-22 | NOT_IN_FORCE IN_FORCE
            2026-12-23   | 2027-06-24 |            |            | 2027-12-23 | NOT_IN_FORCE NOT_IN_FORCE
            2026-12-23   | 2027-06-24 | 2027-09-14 |            | 2026-12-23 | IN_FORCE SCHEDULED SCHEDULED
            2026-12-23   | 2027-06-24 | 2027-06-24 |            | 2026-12-23 | IN_FORCE NOT_IN_FORCE SCHEDULED
            2026-12-23   | 2027-06-24 | 2027-06-24 |            | 2027-06-24 | NOT_IN_FORCE NOT_IN_FORCE IN_FORCE
            2026-12-23   | 2027-06-24 | 2027-06-24 | 2027-06-24 | 2026-12-23 | IN_FORCE NOT_IN_FORCE NOT_IN_FORCE
            2026-12-23   | 2027-06-24 |            | 2027-06-06 | 2026-12-23 | IN_FORCE REVERSED
            2026-12-23   | 2027-06-24 |            | 2027-06-06 | 2027-06-05 | IN_FORCE REVERSED
            2026-12-23   | 2027-06-24 |            | 2027-06-06 | 2027-06-06 | NOT_IN_FORCE REVERSED
            2026-12-23   | 2027-06-24 |            | 2027-06-06 | 2027-06-24 | NOT_IN_FORCE REVERSED
            2026-12-23   | 2027-06-24 |            | 2027-06-24 | 2026-12-23 | IN_FORCE NOT_IN_FORCE
            2026-12-23   | 2027-06-24 |            | 2027-06-24 | 2027-06-23 | IN_FORCE NOT_IN_FORCE
            2026-12-23   | 2027-06-24 |            | 2027-06-24 | 2027-06-24 | NOT_IN_FORCE NOT_IN_FORCE
            2026-12-23   | 2027-06-24 |            | 2027-09-14 | 2026-12-23 | IN_FORCE SCHEDULED
            2026-12-23   | 2027-06-24 |            | 2027-09-14 | 2027-09-13 | NOT_IN_FORCE IN_FORCE
            2026-12-23   | 2027-06-24 |            | 2027-09-14 | 2027-09-14 | NOT_IN_FORCE NOT_IN_FORCE
            2026-12-23   | 2027-06-24 |            | 2027-09-14 | 2027-12-23 | NOT_IN_FORCE NOT_IN_FORCE
            2027-01-10   |            |            |            | 2027-01-09 | SCHEDULED
            2027-01-10   | 2027-01-10 |            |            | 2027-01-09 | NOT_IN_FORCE SCHEDULED
            2027-01-10   | 2027-02-01 |            | 2027-02-01 | 2027-01-09 | SCHEDULED NOT_IN_FORCE
            2027-01-10   |            |            | 2027-01-10 | 2027-01-09 | NOT_IN_FORCE
            """)
    void R05_AC2_gives_each_version_its_state_on_a_day(
            LocalDate start,
            LocalDate second,
            LocalDate third,
            LocalDate cancelledFrom,
            LocalDate date,
            String expected) {
        Policy policy = issued(start);
        if (second != null) {
            endorse(policy, "600000.00", "1386.00", second);
        }
        if (third != null) {
            endorse(policy, "700000.00", "1617.00", third);
        }
        if (cancelledFrom != null) {
            policy.cancel(cancelledFrom, "Shop closed", AUTHOR, NOW, TODAY, IDS);
        }

        assertStates(
                policy,
                date,
                Arrays.stream(expected.split(" ")).map(VersionState::valueOf).toList());
    }

    /** An undone endorsement of S12: version 3 is reversed and the policy goes on. */
    @Test
    void R05_AC2_ignores_a_reversed_version_of_a_policy_that_is_not_cancelled() {
        Policy policy = withReversedNewest();

        assertStates(policy, TODAY, List.of(IN_FORCE, SCHEDULED, REVERSED));
        assertStates(policy, JUNE_24, List.of(NOT_IN_FORCE, IN_FORCE, REVERSED));
        assertThat(policy.versionInForceOn(JUNE_24)).map(PolicyVersion::number).contains(2);
    }

    @Test
    void ARC_14_the_states_cannot_be_changed() {
        List<VersionState> states = issued(TODAY).versionStatesOn(TODAY);

        assertThatThrownBy(() -> states.add(SCHEDULED)).isInstanceOf(UnsupportedOperationException.class);
    }

    private static void assertStates(Policy policy, LocalDate date, List<VersionState> expected) {
        List<VersionState> states = policy.versionStatesOn(date);

        assertThat(states).isEqualTo(expected);
        assertThat(states.stream().filter(IN_FORCE::equals))
                .hasSize(policy.noPremiumReasonOn(date).isEmpty() ? 1 : 0);
    }

    private static Policy withReversedNewest() {
        Policy policy = issued(TODAY);
        endorse(policy, "600000.00", "1386.00", JUNE_24);
        endorse(policy, "700000.00", "1617.00", JUNE_24);
        List<PolicyVersion> versions = policy.versions();
        PolicyVersion newest = versions.getLast();
        var reversed = new PolicyVersion(
                newest.number(), newest.insuredValue(), newest.premium(), newest.effectiveFrom(), true);
        var header = new Policy.Header(
                policy.id(),
                policy.number(),
                policy.quoteId(),
                policy.businessName(),
                policy.businessType(),
                policy.term(),
                policy.createdAt());
        return Policy.restore(header, null, List.of(versions.get(0), versions.get(1), reversed), policy.movements(), 2);
    }

    private static Policy issued(LocalDate start) {
        var quote = new ConvertedQuote(
                UUID.randomUUID(),
                "First Shop",
                BusinessType.RETAIL_SHOP,
                Money.of("300000.00"),
                start,
                premium("630.00"));
        return Policy.issueFrom(new PolicyId(UUID.randomUUID()), PolicyNumber.of(1), quote, AUTHOR, NOW, IDS);
    }

    private static void endorse(Policy policy, String value, String annual, LocalDate date) {
        policy.endorse(Money.of(value), date, "New stock", AUTHOR, NOW, TODAY, IDS, (type, insured) -> premium(annual));
    }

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
}
