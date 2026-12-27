package com.northgate.policy.application.service;

import com.northgate.policy.application.command.PreviewCancellationCommand;
import com.northgate.policy.application.port.IdGenerator;
import com.northgate.policy.application.result.CancellationPreview;
import com.northgate.policy.domain.model.PolicyId;
import com.northgate.policy.domain.model.PremiumMovement;
import com.northgate.policy.domain.model.Term;
import com.northgate.shared.Money;
import java.util.List;
import org.springframework.stereotype.Service;

/** Says what a cancellation would do, without doing it. */
@Service
public class PreviewCancellation {

    private final ChangeTransactions transactions;
    private final IdGenerator ids;

    PreviewCancellation(ChangeTransactions transactions, IdGenerator ids) {
        this.transactions = transactions;
        this.ids = ids;
    }

    public CancellationPreview preview(PreviewCancellationCommand command) {
        ChangeTransactions.Proposal proposal = transactions.propose(
                new PolicyId(command.policyId()),
                command.expectedRevision(),
                CancelPolicy.change(command.effectiveDate(), command.reason(), ids));
        Term term = proposal.policy().term();
        List<PremiumMovement> added = proposal.added();
        return new CancellationPreview(
                command.effectiveDate(),
                term.daysRemainingFrom(command.effectiveDate()),
                term.days(),
                term.lastDayWithCoverIfCancelledFrom(command.effectiveDate()).orElse(null),
                added.getLast().amount(),
                added.subList(0, added.size() - 1),
                added.stream().map(PremiumMovement::amount).reduce(Money.of("0.00"), Money::plus));
    }
}
