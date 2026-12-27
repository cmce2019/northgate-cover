package com.northgate.policy.application.service;

import com.northgate.policy.application.port.OperationLog;
import com.northgate.shared.BusinessRuleViolation;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;
import java.util.function.Function;

/** Keeps what each use case reported, as one text for each transaction. */
class InMemoryOperationLog implements OperationLog {

    final List<String> lines = new ArrayList<>();

    /** True while the work of a transaction runs. */
    boolean working;

    @Override
    public <T> T inTransaction(Operation operation, UUID idempotencyKey, Function<Ids, T> work) {
        var line = new StringBuilder(operation + " key=" + idempotencyKey);
        var ids = new Ids() {
            @Override
            public void quote(UUID id) {
                line.append(" quote=").append(id);
            }

            @Override
            public void policy(UUID id) {
                line.append(" policy=").append(id);
            }

            @Override
            public void movements(List<UUID> movements) {
                line.append(" movements=").append(movements);
            }

            @Override
            public void replayed() {
                line.append(" replayed");
            }
        };
        working = true;
        try {
            return work.apply(ids);
        } catch (BusinessRuleViolation violation) {
            line.append(' ').append(violation.code());
            throw violation;
        } finally {
            working = false;
            lines.add(line.toString());
        }
    }
}
