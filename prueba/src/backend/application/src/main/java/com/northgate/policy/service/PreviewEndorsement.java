package com.northgate.policy.service;

import com.northgate.policy.command.PreviewEndorsementCommand;
import com.northgate.policy.model.Policy;
import com.northgate.policy.model.PolicyId;
import com.northgate.policy.model.PolicyVersion;
import com.northgate.policy.model.PremiumMovement;
import com.northgate.policy.result.EndorsementPreview;
import com.northgate.rating.contract.PremiumRating;
import com.northgate.shared.IdGenerator;
import com.northgate.shared.Money;
import java.util.Comparator;
import java.util.List;
import org.springframework.stereotype.Service;

/** Says what an endorsement would do, without doing it. */
@Service
public class PreviewEndorsement {

    private final ChangeTransactions transactions;
    private final PremiumRating rating;
    private final IdGenerator ids;

    PreviewEndorsement(ChangeTransactions transactions, PremiumRating rating, IdGenerator ids) {
        this.transactions = transactions;
        this.rating = rating;
        this.ids = ids;
    }

    public EndorsementPreview preview(PreviewEndorsementCommand command) {
        ChangeTransactions.Proposal proposal = transactions.propose(
                new PolicyId(command.policyId()),
                command.expectedRevision(),
                EndorsePolicy.change(command.insuredValue(), command.effectiveDate(), command.reason(), ids, rating));
        Policy policy = proposal.policy();
        List<PremiumMovement> added = proposal.added();
        // What the policy had and keeps: the later versions are reversed now.
        PolicyVersion before = policy.versions().stream()
                .limit(proposal.versionsBefore())
                .filter(version -> !version.reversed())
                .max(Comparator.comparingInt(PolicyVersion::number))
                .orElseThrow();
        PolicyVersion after = policy.versionInForceOn(command.effectiveDate()).orElseThrow();
        // With the value of that date nothing is added but the reversals.
        int reversals = after.equals(before) ? added.size() : added.size() - 1;
        return new EndorsementPreview(
                command.effectiveDate(),
                policy.term().daysRemainingFrom(command.effectiveDate()),
                policy.term().days(),
                before,
                after,
                added.stream().map(PremiumMovement::amount).reduce(Money.of("0.00"), Money::plus),
                added.subList(0, reversals));
    }
}
