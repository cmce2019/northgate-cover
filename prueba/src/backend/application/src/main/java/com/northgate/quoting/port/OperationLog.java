package com.northgate.quoting.application.port;

import java.util.UUID;
import java.util.function.Supplier;

/**
 * Records each transaction that tries to change a quote, and if it was saved. It takes only the ID, so no name or
 * comment of a client can reach it.
 */
public interface OperationLog {

    enum Operation {
        CREATE_QUOTE,
        REVIEW_QUOTE
    }

    /** Called first inside a transaction, with all its work. It opens none. */
    <T> T inTransaction(Operation operation, UUID quoteId, Supplier<T> work);
}
