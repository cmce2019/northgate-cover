package com.northgate.policy.service;

import com.northgate.policy.command.CancelPolicyCommand;
import com.northgate.policy.model.MovementId;
import com.northgate.policy.model.PolicyId;
import com.northgate.policy.port.CurrentAgent;
import com.northgate.policy.port.IdGenerator;
import com.northgate.policy.port.OperationLog;
import com.northgate.policy.result.Changed;
import org.springframework.stereotype.Service;

/** Ends the cover of a policy from a date, once for each key. */
@Service
public class CancelPolicy {

    private static final OperationLog.Operation OPERATION = OperationLog.Operation.CANCEL_POLICY;

    private final ChangeTransactions transactions;
    private final CurrentAgent agent;
    private final IdGenerator ids;

    public CancelPolicy(ChangeTransactions transactions, CurrentAgent agent, IdGenerator ids) {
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
