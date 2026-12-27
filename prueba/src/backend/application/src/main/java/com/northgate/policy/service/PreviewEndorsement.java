package com.northgate.policy.application.service;

import com.northgate.policy.application.command.PreviewEndorsementCommand;
import com.northgate.policy.application.port.IdGenerator;
import com.northgate.policy.application.result.EndorsementPreview;
import com.northgate.policy.domain.model.Policy;
import com.northgate.policy.domain.model.PolicyId;
import com.northgate.rating.api.PremiumRating;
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
        return new EndorsementPreview(
                command.effectiveDate(),
                policy.term().daysRemainingFrom(command.effectiveDate()),
                policy.term().days(),
                proposal.newestBefore(),
                policy.versions().getLast(),
                proposal.added().getLast().amount());
    }
}
