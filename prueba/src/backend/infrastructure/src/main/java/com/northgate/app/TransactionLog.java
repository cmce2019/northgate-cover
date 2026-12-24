package com.northgate.app;

import com.northgate.policy.application.port.OperationLog;
import com.northgate.quoting.application.port.CurrentAgent;
import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.time.Duration;
import java.util.List;
import java.util.UUID;
import java.util.function.Function;
import java.util.function.Supplier;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.spi.LoggingEventBuilder;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.context.request.RequestAttributes;
import org.springframework.web.context.request.RequestContextHolder;

/**
 * The one line of each transaction that tries to change something. It is written when the transaction is over, because
 * only then it is known whether it was saved. Spring logs what the writing throws, so it cannot change the answer.
 */
@Component
class TransactionLog implements OperationLog, com.northgate.quoting.application.port.OperationLog {

    private static final Logger LOG = LoggerFactory.getLogger(TransactionLog.class);
    private static final String TRANSACTIONS = TransactionLog.class.getName() + ".transactions";

    private final CurrentAgent agent;

    TransactionLog(CurrentAgent agent) {
        this.agent = agent;
    }

    @Override
    public <T> T inTransaction(OperationLog.Operation operation, UUID idempotencyKey, Function<Ids, T> work) {
        Line line = new Line(operation.name(), agent.id());
        line.idempotencyKey = idempotencyKey;
        // A committed transaction of a policy that names no policy only searched for a key, and found nothing.
        line.needsPolicy = true;
        return follow(line, () -> work.apply(line));
    }

    @Override
    public <T> T inTransaction(
            com.northgate.quoting.application.port.OperationLog.Operation operation, UUID quoteId, Supplier<T> work) {
        Line line = new Line(operation.name(), agent.id());
        line.quoteId = quoteId;
        return follow(line, work);
    }

    private static <T> T follow(Line line, Supplier<T> work) {
        TransactionSynchronizationManager.registerSynchronization(line);
        try {
            return work.get();
        } catch (BusinessRuleViolation violation) {
            line.rejection = violation;
            throw violation;
        }
    }

    /** Counts the transactions of the current request. */
    private static int nextTransaction() {
        RequestAttributes request = RequestContextHolder.getRequestAttributes();
        if (request == null) {
            return 1;
        }
        Object before = request.getAttribute(TRANSACTIONS, RequestAttributes.SCOPE_REQUEST);
        int number = before == null ? 1 : (Integer) before + 1;
        request.setAttribute(TRANSACTIONS, number, RequestAttributes.SCOPE_REQUEST);
        return number;
    }

    private static final class Line implements Ids, TransactionSynchronization {

        private final String operation;
        private final String agentId;
        private final int transaction = nextTransaction();
        private final long startNanos = System.nanoTime();
        private boolean needsPolicy;
        private boolean commitStarted;
        private boolean replayed;
        private UUID idempotencyKey;
        private UUID quoteId;
        private UUID policyId;
        private List<UUID> movementIds = List.of();
        private BusinessRuleViolation rejection;

        private Line(String operation, String agentId) {
            this.operation = operation;
            this.agentId = agentId;
        }

        @Override
        public void quote(UUID id) {
            quoteId = id;
        }

        @Override
        public void policy(UUID id) {
            policyId = id;
        }

        @Override
        public void movements(List<UUID> ids) {
            movementIds = List.copyOf(ids);
        }

        @Override
        public void replayed() {
            replayed = true;
        }

        @Override
        public void beforeCommit(boolean readOnly) {
            commitStarted = true;
        }

        @Override
        public void afterCompletion(int status) {
            boolean committed = status == STATUS_COMMITTED;
            if (committed && needsPolicy && policyId == null) {
                return;
            }
            String outcome = outcome(committed);
            LoggingEventBuilder line = (committed || expected() ? LOG.atInfo() : LOG.atWarn())
                    .addKeyValue("event", "transaction")
                    .addKeyValue("operation", operation)
                    .addKeyValue("outcome", outcome)
                    .addKeyValue("transaction", transaction)
                    .addKeyValue("agentId", agentId)
                    .addKeyValue(
                            "durationMs",
                            Duration.ofNanos(System.nanoTime() - startNanos).toMillis());
            addFieldsWithAValue(line, outcome).log("Transaction ended");
        }

        /**
         * Once a commit was sent, Spring reports a rollback also when the database stored the change and only its answer
         * was lost.
         */
        private String outcome(boolean committed) {
            if (committed) {
                return "COMMITTED";
            }
            return commitStarted ? "UNKNOWN" : "ROLLED_BACK";
        }

        private LoggingEventBuilder addFieldsWithAValue(LoggingEventBuilder line, String outcome) {
            line = add(line, "quoteId", quoteId);
            line = add(line, "policyId", policyId);
            line = add(line, "idempotencyKey", idempotencyKey);
            // Rolled back: they never existed. Unknown: they are what to look for in the database.
            if (!"ROLLED_BACK".equals(outcome) && !movementIds.isEmpty()) {
                line = add(line, "movementIds", movementIds);
            }
            line = add(line, "errorCode", rejection == null ? null : rejection.code());
            return add(line, "replayed", replayed ? Boolean.TRUE : null);
        }

        /** A rejection that is no surprise. It has the level of the line of its request. */
        private boolean expected() {
            return !commitStarted
                    && rejection != null
                    && (rejection.kind() == ViolationKind.RULE || rejection.kind() == ViolationKind.NOT_FOUND);
        }

        private static LoggingEventBuilder add(LoggingEventBuilder line, String name, Object value) {
            return value == null ? line : line.addKeyValue(name, value);
        }
    }
}
