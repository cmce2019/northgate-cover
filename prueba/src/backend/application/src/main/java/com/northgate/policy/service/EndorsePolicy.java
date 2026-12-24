package com.northgate.policy.service;

import org.springframework.dao.DuplicateKeyException;
import com.northgate.policy.command.EndorsePolicyCommand;
import com.northgate.policy.model.MovementId;
import com.northgate.policy.model.PolicyId;
import com.northgate.policy.port.CurrentAgent;
import com.northgate.policy.port.IdGenerator;
import com.northgate.policy.result.Changed;
import com.northgate.rating.contract.PremiumRating;
import org.springframework.stereotype.Service;

/** Changes the insured value of a policy from a date, once for each key. */
@Service
public class EndorsePolicy {

    private static final String OPERATION = "ENDORSE_POLICY";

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
        String hash = RequestHash.of(
                OPERATION,
                command.policyId().toString(),
                command.insuredValue().toString(),
                command.effectiveDate().toString(),
                command.reason());
        var request = new ChangeTransactions.Request(
                agent.id(),
                command.key(),
                OPERATION,
                hash,
                new PolicyId(command.policyId()),
                command.expectedRevision());
        try {
            return transactions.change(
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
        } catch (DuplicateKeyException failure) {
            // A request on another policy may have taken the key while this one ran.
            return transactions.repeated(request).orElseThrow(() -> failure);
        }
    }
}
