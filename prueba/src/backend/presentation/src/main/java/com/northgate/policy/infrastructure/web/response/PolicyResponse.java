package com.northgate.policy.infrastructure.web.response;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.northgate.policy.application.result.PolicyDetails;
import com.northgate.policy.domain.model.Agent;
import com.northgate.policy.domain.model.MovementType;
import com.northgate.policy.domain.model.NoPremiumReason;
import com.northgate.policy.domain.model.Policy;
import com.northgate.policy.domain.model.PolicyStatus;
import com.northgate.policy.domain.model.PolicyVersion;
import com.northgate.policy.domain.model.PremiumMovement;
import com.northgate.policy.domain.model.VersionState;
import com.northgate.rating.api.AppliedRating;
import com.northgate.rating.api.BusinessType;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import java.util.stream.IntStream;

/** {@code Policy} in the contract. {@code premiumInForce} is always written, also when it is null. */
public record PolicyResponse(
        UUID id,
        String number,
        UUID quoteId,
        String businessName,
        BusinessType businessType,
        PolicyStatus status,
        LocalDate termStart,
        LocalDate termEnd,
        @JsonInclude(JsonInclude.Include.NON_NULL) LocalDate cancelledFrom,
        String premiumInForce,
        @JsonInclude(JsonInclude.Include.NON_NULL) NoPremiumReason noPremiumReason,
        List<VersionResponse> versions,
        List<MovementResponse> movements) {

    public PolicyResponse {
        versions = List.copyOf(versions);
        movements = List.copyOf(movements);
    }

    record VersionResponse(
            int number,
            String insuredValue,
            String annualPremium,
            LocalDate effectiveFrom,
            VersionState state,
            RatingResponse rating) {}

    record RatingResponse(
            String ratePerThousand,
            String loadingThreshold,
            String loadingFactor,
            String minimumPremium,
            boolean loadingApplied,
            boolean minimumApplied) {}

    record MovementResponse(
            UUID id,
            MovementType type,
            LocalDate effectiveDate,
            String amount,
            String reason,
            AgentResponse recordedBy,
            Instant recordedAt) {}

    record AgentResponse(String id, String name) {}

    public static PolicyResponse of(PolicyDetails details) {
        Policy policy = details.policy();
        var inForce = details.inForce();
        return new PolicyResponse(
                policy.id().value(),
                policy.number().value(),
                policy.quoteId(),
                policy.businessName(),
                policy.businessType(),
                details.status(),
                policy.term().start(),
                policy.term().end(),
                policy.cancelledFrom().orElse(null),
                inForce.map(version -> version.premium().annualPremium().toString())
                        .orElse(null),
                details.noPremiumReason().orElse(null),
                versionsOf(details),
                policy.movements().stream().map(PolicyResponse::movementOf).toList());
    }

    private static List<VersionResponse> versionsOf(PolicyDetails details) {
        List<PolicyVersion> versions = details.policy().versions();
        return IntStream.range(0, versions.size())
                .mapToObj(index ->
                        versionOf(versions.get(index), details.versionStates().get(index)))
                .toList();
    }

    private static VersionResponse versionOf(PolicyVersion version, VersionState state) {
        AppliedRating applied = version.premium().applied();
        var rating = new RatingResponse(
                applied.ratePerThousand().toPlainString(),
                applied.loadingThreshold().toString(),
                applied.loadingFactor().toPlainString(),
                applied.minimumPremium().toString(),
                applied.loadingApplied(),
                applied.minimumApplied());
        return new VersionResponse(
                version.number(),
                version.insuredValue().toString(),
                version.premium().annualPremium().toString(),
                version.effectiveFrom(),
                state,
                rating);
    }

    private static MovementResponse movementOf(PremiumMovement movement) {
        Agent author = movement.recordedBy();
        return new MovementResponse(
                movement.id().value(),
                movement.type(),
                movement.effectiveDate(),
                movement.amount().toString(),
                movement.reason(),
                new AgentResponse(author.id(), author.name()),
                movement.recordedAt());
    }
}
