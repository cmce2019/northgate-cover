package com.northgate.policy.infrastructure.persistence.entity;

import com.northgate.policy.domain.model.Agent;
import com.northgate.policy.domain.model.MovementId;
import com.northgate.policy.domain.model.Policy;
import com.northgate.policy.domain.model.PolicyId;
import com.northgate.policy.domain.model.PolicyNumber;
import com.northgate.policy.domain.model.PolicyVersion;
import com.northgate.policy.domain.model.PremiumMovement;
import com.northgate.policy.domain.model.Term;
import com.northgate.rating.api.AppliedRating;
import com.northgate.rating.api.RatedPremium;
import com.northgate.shared.Money;
import java.util.List;
import java.util.UUID;
import java.util.stream.IntStream;

public final class PolicyEntityMapper {

    private PolicyEntityMapper() {}

    public static PolicyEntity toEntity(Policy policy) {
        var row = new PolicyEntity();
        row.id = policy.id().value();
        row.number = policy.number().value();
        row.quoteId = policy.quoteId();
        row.businessName = policy.businessName();
        row.businessType = policy.businessType();
        row.termStart = policy.term().start();
        row.termEnd = policy.term().end();
        row.cancelledFrom = policy.cancelledFrom().orElse(null);
        row.createdAt = policy.createdAt();
        return row;
    }

    /** Copies what can change in the stored rows. The movements never do. */
    public static void update(Policy policy, PolicyEntity row, List<PolicyVersionEntity> versions) {
        row.cancelledFrom = policy.cancelledFrom().orElse(null);
        for (int index = 0; index < versions.size(); index++) {
            versions.get(index).reversed = policy.versions().get(index).reversed();
        }
    }

    public static PolicyVersionEntity toEntity(UUID id, PolicyId policy, PolicyVersion version) {
        var row = new PolicyVersionEntity();
        row.id = id;
        row.policyId = policy.value();
        row.number = version.number();
        row.insuredValue = version.insuredValue().amount();
        row.annualPremium = version.premium().annualPremium().amount();
        AppliedRating applied = version.premium().applied();
        row.ratePerThousand = applied.ratePerThousand();
        row.loadingThreshold = applied.loadingThreshold().amount();
        row.loadingFactor = applied.loadingFactor();
        row.minimumPremium = applied.minimumPremium().amount();
        row.loadingApplied = applied.loadingApplied();
        row.minimumApplied = applied.minimumApplied();
        row.effectiveFrom = version.effectiveFrom();
        row.reversed = version.reversed();
        return row;
    }

    /** Numbered from 1 in the order they were recorded. */
    public static List<PremiumMovementEntity> toMovementEntities(Policy policy) {
        List<PremiumMovement> movements = policy.movements();
        return IntStream.range(0, movements.size())
                .mapToObj(index -> toEntity(policy.id(), index + 1, movements.get(index)))
                .toList();
    }

    private static PremiumMovementEntity toEntity(PolicyId policy, int number, PremiumMovement movement) {
        var row = new PremiumMovementEntity();
        row.id = movement.id().value();
        row.policyId = policy.value();
        row.number = number;
        row.type = movement.type();
        row.effectiveDate = movement.effectiveDate();
        row.amount = movement.amount().amount();
        row.reason = movement.reason();
        row.recordedById = movement.recordedBy().id();
        row.recordedByName = movement.recordedBy().name();
        row.recordedAt = movement.recordedAt();
        return row;
    }

    public static Policy toPolicy(
            PolicyEntity row, List<PolicyVersionEntity> versions, List<PremiumMovementEntity> movements) {
        var header = new Policy.Header(
                new PolicyId(row.id),
                new PolicyNumber(row.number),
                row.quoteId,
                row.businessName,
                row.businessType,
                new Term(row.termStart, row.termEnd),
                row.createdAt);
        return Policy.restore(
                header,
                row.cancelledFrom,
                versions.stream().map(PolicyEntityMapper::toVersion).toList(),
                movements.stream().map(PolicyEntityMapper::toMovement).toList(),
                row.version);
    }

    private static PolicyVersion toVersion(PolicyVersionEntity row) {
        var applied = new AppliedRating(
                row.ratePerThousand,
                new Money(row.loadingThreshold),
                row.loadingFactor,
                new Money(row.minimumPremium),
                row.loadingApplied,
                row.minimumApplied);
        return new PolicyVersion(
                row.number,
                new Money(row.insuredValue),
                new RatedPremium(new Money(row.annualPremium), applied),
                row.effectiveFrom,
                row.reversed);
    }

    private static PremiumMovement toMovement(PremiumMovementEntity row) {
        return new PremiumMovement(
                new MovementId(row.id),
                row.type,
                row.effectiveDate,
                new Money(row.amount),
                row.reason,
                new Agent(row.recordedById, row.recordedByName),
                row.recordedAt);
    }
}
