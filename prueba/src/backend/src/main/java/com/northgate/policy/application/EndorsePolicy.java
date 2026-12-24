package com.northgate.policy.application;

import com.northgate.policy.domain.MovementId;
import com.northgate.policy.domain.PolicyId;
import com.northgate.rating.api.PremiumRating;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.stereotype.Service;

/** Changes the insured value of a policy from a date, once for each key. */
@Service
public class EndorsePolicy {

    private static final String OPERATION = "ENDORSE_POLICY";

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
