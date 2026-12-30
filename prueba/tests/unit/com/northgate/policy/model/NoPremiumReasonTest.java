package com.northgate.policy.model;

import com.northgate.shared.Agent;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.quoting.contract.ConvertedQuote;
import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.Money;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** Term from 2027-01-10 to 2028-01-09. Cancellations are recorded before it starts. */
class NoPremiumReasonTest {

    private static final LocalDate TODAY = LocalDate.parse("2026-12-23");
    private static final LocalDate START = LocalDate.parse("2027-01-10");
    private static final Instant NOW = Instant.parse("2026-12-23T09:15:30Z");
    private static final Agent AUTHOR = new Agent("agent-a", "Agent A");
    private static final Supplier<MovementId> IDS = () -> new MovementId(UUID.randomUUID());

    private static Policy policy() {
        var premium = new RatedPremium(
                Money.of("630.00"),
                new AppliedRating(
                        new BigDecimal("2.10"),
                        Money.of("500000.00"),
                        new BigDecimal("1.10"),
                        Money.of("150.00"),
                        false,
                        false));
        var quote = new ConvertedQuote(
                UUID.randomUUID(), "First Shop", BusinessType.RETAIL_SHOP, Money.of("300000.00"), START, premium);
        return Policy.issueFrom(new PolicyId(UUID.randomUUID()), PolicyNumber.of(1), quote, AUTHOR, NOW, IDS);
    }

    @ParameterizedTest
    @CsvSource({
        "2027-01-09, NOT_STARTED",
        "2027-01-10, ",
        "2028-01-09, ",
        "2028-01-10, ENDED",
    })
    void R05_AC3_says_why_there_is_no_premium_around_the_term(LocalDate date, NoPremiumReason reason) {
        assertReason(policy(), date, reason);
    }

    @ParameterizedTest
    @CsvSource({
        // Cancelled from a later day: it still has to start.
        "2027-02-01, 2027-01-09, NOT_STARTED",
        "2027-02-01, 2027-01-10, ",
        "2027-02-01, 2027-01-31, ",
        "2027-02-01, 2027-02-01, CANCELLED",
        "2027-02-01, 2028-01-10, CANCELLED",
        // Cancelled from its first day: it never starts.
        "2027-01-10, 2026-12-23, CANCELLED",
        "2027-01-10, 2027-01-09, CANCELLED",
        "2027-01-10, 2027-01-10, CANCELLED",
    })
    void R05_AC3_says_why_there_is_no_premium_of_a_cancelled_policy(
            LocalDate cancelledFrom, LocalDate date, NoPremiumReason reason) {
        Policy policy = policy();
        policy.cancel(cancelledFrom, "Shop closed", AUTHOR, NOW, TODAY, IDS);

        assertReason(policy, date, reason);
    }

    private static void assertReason(Policy policy, LocalDate date, NoPremiumReason reason) {
        assertThat(policy.noPremiumReasonOn(date).orElse(null)).isEqualTo(reason);
        assertThat(policy.versionInForceOn(date).isEmpty()).isEqualTo(reason != null);
    }
}
