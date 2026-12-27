package com.northgate.policy.application.service;

import com.northgate.policy.application.command.EndorsePolicyCommand;
import com.northgate.policy.application.port.CurrentAgent;
import com.northgate.policy.application.port.IdGenerator;
import com.northgate.policy.application.port.OperationLog;
import com.northgate.policy.application.result.Changed;
import com.northgate.policy.domain.model.MovementId;
import com.northgate.policy.domain.model.PolicyId;
import com.northgate.rating.api.PremiumRating;
import com.northgate.shared.Money;
import java.time.LocalDate;
import org.springframework.stereotype.Service;

/** Changes the insured value of a policy from a date, once for each key. */
@Service
public class EndorsePolicy {

    private static final OperationLog.Operation OPERATION = OperationLog.Operation.ENDORSE_POLICY;

    private final ChangeTransactions transactions;
    private final CurrentAgent agent;
    private final PremiumRating rating;
    private final IdGenerator ids;

    EndorsePolicy(ChangeTransactions transactions, CurrentAgent agent, PremiumRating rating, IdGenerator ids) {
        this.transactions = transactions;
        this.agent = agent;
        this.rating = rating;
        this.ids = ids;
    }

    /** Without a transaction of its own: after a failure, the key is looked for in a new one. */
    public Changed endorse(EndorsePolicyCommand command) {
        var request = ChangeTransactions.Request.of(
                agent.id(),
                command.key(),
                OPERATION,
                new PolicyId(command.policyId()),
                command.expectedRevision(),
                command.insuredValue().toString(),
                command.effectiveDate().toString(),
                command.reason());
        return ChangeTransactions.once(
                transactions,
                request,
                change(command.insuredValue(), command.effectiveDate(), command.reason(), ids, rating));
    }

    /** The endorsement itself, the same when it is saved and when it is only looked at. */
    static ChangeTransactions.Change change(
            Money insuredValue, LocalDate effectiveDate, String reason, IdGenerator ids, PremiumRating rating) {
        return (policy, author, now, today) -> policy.endorse(
                insuredValue, effectiveDate, reason, author, now, today, () -> new MovementId(ids.newId()), rating);
    }
}
