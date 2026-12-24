package com.northgate.policy.application.service;

import com.northgate.policy.application.port.CurrentAgent;
import com.northgate.policy.application.port.OperationLog;
import com.northgate.policy.application.result.Issued;
import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.util.UUID;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;

/** Issues a policy from a quote, once for each key. */
@Service
public class IssuePolicy {

    private static final String OPERATION = OperationLog.Operation.ISSUE_POLICY.name();

    private final IssueTransactions transactions;
    private final CurrentAgent agent;

    IssuePolicy(IssueTransactions transactions, CurrentAgent agent) {
        this.transactions = transactions;
        this.agent = agent;
    }

    /** Without a transaction of its own: after a failure, the key is looked for in a new one. */
    public Issued issue(UUID key, UUID quoteId) {
        var request = new IssueTransactions.Request(
                agent.id(), key, RequestHash.of(OPERATION, quoteId.toString()), OPERATION, quoteId);
        try {
            return transactions.issue(request);
        } catch (BusinessRuleViolation | DuplicateKeyException failure) {
            // A request with the same key may have won while this one waited.
            if (failure instanceof BusinessRuleViolation violation && violation.kind() != ViolationKind.CONFLICT) {
                throw failure;
            }
            return transactions.repeated(request).orElseThrow(() -> failure);
        }
    }
}
