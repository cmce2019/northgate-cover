package com.northgate.policy.service;

import com.northgate.policy.command.EndorsePolicyCommand;
import com.northgate.policy.model.MovementId;
import com.northgate.policy.model.PolicyId;
import com.northgate.policy.port.CurrentAgent;
import com.northgate.policy.port.IdGenerator;
import com.northgate.policy.port.OperationLog;
import com.northgate.policy.result.Changed;
import com.northgate.rating.contract.PremiumRating;
import org.springframework.stereotype.Service;

/** Changes the insured value of a policy from a date, once for each key. */
@Service
public class EndorsePolicy {

    private static final OperationLog.Operation OPERATION = OperationLog.Operation.ENDORSE_POLICY;

    private final ChangeTransactions transactions;
    private final CurrentAgent agent;
    private final PremiumRating rating;
    private final IdGenerator ids;

    public EndorsePolicy(ChangeTransactions transactions, CurrentAgent agent, PremiumRating rating, IdGenerator ids) {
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
                (policy, author, now, today) -> policy.endorse(
                        command.insuredValue(),
                        command.effectiveDate(),
                        command.reason(),
                        author,
                        now,
                        today,
                        () -> new MovementId(ids.newId()),
                        rating));
    }
}
