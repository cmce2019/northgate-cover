package com.northgate.quoting.application.service;

import com.northgate.quoting.application.port.OperationLog;
import com.northgate.shared.BusinessRuleViolation;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.function.Supplier;

/** Keeps what each use case reported, as one text for each transaction. */
class InMemoryOperationLog implements OperationLog {

    final List<String> lines = new ArrayList<>();

    /** True while the work of a transaction runs. */
    boolean working;

    @Override
    public <T> T inTransaction(Operation operation, UUID quoteId, Supplier<T> work) {
        String line = operation + " " + quoteId;
        working = true;
        try {
            T result = work.get();
            lines.add(line);
            return result;
        } catch (BusinessRuleViolation violation) {
            lines.add(line + " " + violation.code());
            throw violation;
        } finally {
            working = false;
        }
    }
}
