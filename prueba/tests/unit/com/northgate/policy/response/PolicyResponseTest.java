package com.northgate.policy.response;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.northgate.policy.model.Agent;
import com.northgate.policy.model.MovementId;
import com.northgate.policy.model.MovementType;
import com.northgate.policy.model.NoPremiumReason;
import com.northgate.policy.model.Policy;
import com.northgate.policy.model.PolicyId;
import com.northgate.policy.model.PolicyNumber;
import com.northgate.policy.model.PolicyStatus;
import com.northgate.policy.model.VersionState;
import com.northgate.policy.result.PolicyDetails;
import com.northgate.quoting.contract.ConvertedQuote;
import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.Money;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.UUID;
import java.util.function.Supplier;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class PolicyResponseTest {

    private static final Agent AGENT = new Agent("agent-a", "Agent A");
    private static final Instant NOW = Instant.parse("2026-12-23T09:15:30.123456Z");
    private static final Supplier<MovementId> IDS = () -> new MovementId(UUID.randomUUID());

    @Test
    void R02_AC1_a_policy_response_copies_its_versions_and_movements() {
        var versions = new ArrayList<PolicyResponse.VersionResponse>();
        var movements = new ArrayList<PolicyResponse.MovementResponse>();
        var response = new PolicyResponse(
                null, null, null, null, null, null, null, null, null, null, null, versions, movements);

        versions.add(new PolicyResponse.VersionResponse(1, null, null, null, null, null));
        movements.add(new PolicyResponse.MovementResponse(null, null, null, null, null, null, null));

        assertThat(response.versions()).isEmpty();
        assertThat(response.movements()).isEmpty();
        assertThatThrownBy(() -> response.versions().clear()).isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(() -> response.movements().clear()).isInstanceOf(UnsupportedOperationException.class);
    }

    /** Insured for 300000.00 at 630.00 a year, from 2026-12-23 to 2027-12-22. */
    private static Policy policy() {
        var applied = new AppliedRating(
                new BigDecimal("2.10"), Money.of("500000.00"), new BigDecimal("1.10"), Money.of("150.00"), false, true);
        var quote = new ConvertedQuote(
                UUID.randomUUID(),
                "First Shop",
                BusinessType.RETAIL_SHOP,
                Money.of("300000.00"),
                LocalDate.parse("2026-12-23"),
                new RatedPremium(Money.of("630.00"), applied));
        return Policy.issueFrom(new PolicyId(UUID.randomUUID()), PolicyNumber.of(1), quote, AGENT, NOW, IDS);
    }

    @Test
    void R02_AC1_a_policy_response_has_every_value_in_its_place() {
        Policy policy = policy();
        policy.cancel(LocalDate.parse("2027-06-24"), "Shop closed", AGENT, NOW, LocalDate.parse("2026-12-23"), IDS);

        PolicyResponse response = PolicyResponse.of(PolicyDetails.of(policy, LocalDate.parse("2026-12-23")));

        assertThat(response.number()).isEqualTo("NC-000001");
        assertThat(response.id()).isEqualTo(policy.id().value());
        assertThat(response.quoteId()).isEqualTo(policy.quoteId());
        assertThat(response.businessName()).isEqualTo("First Shop");
        assertThat(response.businessType()).isEqualTo(BusinessType.RETAIL_SHOP);
        assertThat(response.status()).isEqualTo(PolicyStatus.CANCELLED);
        assertThat(response.termStart()).isEqualTo(LocalDate.parse("2026-12-23"));
        assertThat(response.termEnd()).isEqualTo(LocalDate.parse("2027-12-22"));
        assertThat(response.cancelledFrom()).isEqualTo(LocalDate.parse("2027-06-24"));
        assertThat(response.versions())
                .containsExactly(new PolicyResponse.VersionResponse(
                        1,
                        "300000.00",
                        "630.00",
                        LocalDate.parse("2026-12-23"),
                        VersionState.IN_FORCE,
                        new PolicyResponse.RatingResponse("2.10", "500000.00", "1.10", "150.00", false, true)));
        var author = new PolicyResponse.AgentResponse("agent-a", "Agent A");
        // 630.00 x 182 / 365 = 314.136...
        assertThat(response.movements())
                .containsExactly(
                        new PolicyResponse.MovementResponse(
                                policy.movements().getFirst().id().value(),
                                MovementType.ISSUE,
                                LocalDate.parse("2026-12-23"),
                                "630.00",
                                "Issued from quote " + policy.quoteId(),
                                author,
                                NOW),
                        new PolicyResponse.MovementResponse(
                                policy.movements().getLast().id().value(),
                                MovementType.CANCELLATION,
                                LocalDate.parse("2027-06-24"),
                                "-314.14",
                                "Shop closed",
                                author,
                                NOW));
    }

    @ParameterizedTest
    @CsvSource(
            nullValues = "none",
            value = {
                "none,       2026-12-22, ACTIVE,    none,   NOT_STARTED",
                "none,       2026-12-23, ACTIVE,    630.00, none",
                "none,       2027-12-22, ACTIVE,    630.00, none",
                "none,       2027-12-23, EXPIRED,   none,   ENDED",
                "2027-06-24, 2027-06-23, CANCELLED, 630.00, none",
                "2027-06-24, 2027-06-24, CANCELLED, none,   CANCELLED"
            })
    void R05_AC3_a_response_has_the_premium_in_force_or_why_there_is_none(
            LocalDate cancelledFrom, LocalDate today, PolicyStatus status, String premium, NoPremiumReason reason) {
        Policy policy = policy();
        if (cancelledFrom != null) {
            policy.cancel(cancelledFrom, "Shop closed", AGENT, NOW, LocalDate.parse("2026-12-23"), IDS);
        }

        PolicyResponse response = PolicyResponse.of(PolicyDetails.of(policy, today));

        assertThat(response.status()).isEqualTo(status);
        assertThat(response.premiumInForce()).isEqualTo(premium);
        assertThat(response.noPremiumReason()).isEqualTo(reason);
    }
}
