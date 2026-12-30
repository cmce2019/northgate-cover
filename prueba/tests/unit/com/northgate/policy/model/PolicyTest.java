package com.northgate.policy.model;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.quoting.contract.ConvertedQuote;
import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.Agent;
import com.northgate.shared.Money;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import org.junit.jupiter.api.Test;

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
}
