package com.northgate.policy.response;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.policy.model.Agent;
import com.northgate.policy.model.MovementId;
import com.northgate.policy.model.MovementType;
import com.northgate.policy.model.PremiumMovement;
import com.northgate.policy.result.CancellationPreview;
import com.northgate.shared.Money;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class CancellationPreviewResponseTest {

    @Test
    void S23_AC2_a_cancellation_preview_has_its_days_and_each_reversal_in_its_place() {
        var reversal = new PremiumMovement(
                new MovementId(UUID.randomUUID()),
                MovementType.ENDORSEMENT,
                LocalDate.parse("2027-06-24"),
                Money.of("-376.96"),
                "Shop closed",
                new Agent("agent-a", "Agent A"),
                Instant.parse("2026-12-23T09:00:00Z"));
        var preview = new CancellationPreview(
                LocalDate.parse("2027-06-06"),
                200,
                365,
                LocalDate.parse("2027-06-05"),
                Money.of("-345.21"),
                List.of(reversal),
                Money.of("-722.17"));

        assertThat(CancellationPreviewResponse.of(preview))
                .isEqualTo(new CancellationPreviewResponse(
                        LocalDate.parse("2027-06-06"),
                        200,
                        365,
                        LocalDate.parse("2027-06-05"),
                        "-345.21",
                        List.of(new CancellationPreviewResponse.Reversal(LocalDate.parse("2027-06-24"), "-376.96")),
                        "-722.17"));
    }
}
