package com.northgate.policy.application.port;

import java.util.List;
import java.util.UUID;
import java.util.function.Function;

/**
 * Records each transaction that tries to change a policy, and if it was saved. It takes only IDs, so no name or reason
 * of a client can reach it.
 */
public interface OperationLog {

    /** The name is also part of the hash of an idempotency key: a new name would reject stored keys. */
    enum Operation {
        ISSUE_POLICY,
        ENDORSE_POLICY,
        CANCEL_POLICY
    }

    /** Called first inside a transaction, with all its work. It opens none. */
    <T> T inTransaction(Operation operation, UUID idempotencyKey, Function<Ids, T> work);

    /** What the work learns about the transaction. */
    interface Ids {

        void quote(UUID id);

        void policy(UUID id);

        /** The movements that this transaction adds, in the order of their number. */
        void movements(List<UUID> ids);

        /** An earlier request made the change. */
        void replayed();
    }
}
