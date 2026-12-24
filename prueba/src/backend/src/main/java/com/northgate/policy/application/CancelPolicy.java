package com.northgate.policy.application;

import com.northgate.policy.domain.MovementId;
import com.northgate.policy.domain.PolicyId;
import org.springframework.stereotype.Service;

/** Ends the cover of a policy from a date, once for each key. */
@Service
public class CancelPolicy {

    private static final OperationLog.Operation OPERATION = OperationLog.Operation.CANCEL_POLICY;

    private final ChangeTransactions transactions;
    private final CurrentAgent agent;
    private final IdGenerator ids;

    CancelPolicy(ChangeTransactions transactions, CurrentAgent agent, IdGenerator ids) {
        this.transactions = transactions;
        this.agent = agent;
        this.ids = ids;
    }

    /** Without a transaction of its own, as every change. */
    public Changed cancel(CancelPolicyCommand command) {
        var request = ChangeTransactions.Request.of(
                agent.id(),
                command.key(),
                OPERATION,
                new PolicyId(command.policyId()),
                command.expectedRevision(),
                command.effectiveDate().toString(),
                command.reason());
        return ChangeTransactions.once(
                transactions,
                request,
                (policy, author, now, today) -> policy.cancel(
                        command.effectiveDate(),
                        command.reason(),
                        author,
                        now,
                        today,
                        () -> new MovementId(ids.newId())));
    }
}
