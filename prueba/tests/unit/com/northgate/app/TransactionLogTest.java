package com.northgate.app;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.northgate.policy.port.OperationLog;
import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.slf4j.LoggerFactory;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.TransactionSystemException;
import org.springframework.transaction.support.AbstractPlatformTransactionManager;
import org.springframework.transaction.support.DefaultTransactionStatus;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.context.request.RequestContextHolder;
import org.springframework.web.context.request.ServletRequestAttributes;

class TransactionLogTest {

    private static final UUID KEY = UUID.randomUUID();
    private static final UUID QUOTE = UUID.randomUUID();
    private static final UUID POLICY = UUID.randomUUID();
    private static final UUID MOVEMENT = UUID.randomUUID();

    private final Logger logger = (Logger) LoggerFactory.getLogger(TransactionLog.class);
    private final ListAppender<ILoggingEvent> lines = new ListAppender<>();
    private RuntimeException commitFailure;
    private RuntimeException rollbackFailure;

    private final TransactionTemplate transaction = new TransactionTemplate(new AbstractPlatformTransactionManager() {
        @Override
        protected Object doGetTransaction() {
            return new Object();
        }

        @Override
        protected void doBegin(Object transaction, TransactionDefinition definition) {}

        @Override
        protected void doCommit(DefaultTransactionStatus status) {
            if (commitFailure != null) {
                throw commitFailure;
            }
        }

        @Override
        protected void doRollback(DefaultTransactionStatus status) {
            if (rollbackFailure != null) {
                throw rollbackFailure;
            }
        }
    });

    private final TransactionLog log = new TransactionLog(new com.northgate.quoting.port.CurrentAgent() {
        @Override
        public String id() {
            return "agent-a";
        }

        @Override
        public String name() {
            return "Agent A";
        }
    });

    private static final class Violation extends BusinessRuleViolation {
        private Violation(ViolationKind kind) {
            super("SOMETHING", kind, "Something.", null, Map.of());
        }
    }

    @BeforeEach
    void capture() {
        lines.start();
        logger.addAppender(lines);
    }

    @AfterEach
    void release() {
        logger.detachAppender(lines);
        RequestContextHolder.resetRequestAttributes();
    }

    private String issue(Function<OperationLog.Ids, String> work) {
        return transaction.execute(_ -> log.inTransaction(OperationLog.Operation.ISSUE_POLICY, KEY, work));
    }

    private static String stored(OperationLog.Ids ids) {
        ids.quote(QUOTE);
        ids.policy(POLICY);
        ids.movements(List.of(MOVEMENT));
        return "answer";
    }

    private static Map<String, Object> fields(ILoggingEvent line) {
        var fields = new LinkedHashMap<String, Object>();
        line.getKeyValuePairs().forEach(pair -> fields.put(pair.key, pair.value));
        return fields;
    }

    private Map<String, Object> onlyLine(Level level) {
        assertThat(lines.list).hasSize(1);
        ILoggingEvent line = lines.list.getFirst();
        assertThat(line.getLevel()).isEqualTo(level);
        assertThat(line.getFormattedMessage()).isEqualTo("Transaction ended");
        return fields(line);
    }

    @Test
    void S15_AC1_a_committed_transaction_has_one_line_written_after_it() {
        String answer = transaction.execute(_ -> log.inTransaction(OperationLog.Operation.ISSUE_POLICY, KEY, ids -> {
            String result = stored(ids);
            assertThat(lines.list).isEmpty();
            return result;
        }));

        assertThat(answer).isEqualTo("answer");
        Map<String, Object> line = onlyLine(Level.INFO);
        assertThat((Long) line.remove("durationMs")).isNotNegative();
        assertThat(line)
                .containsExactlyInAnyOrderEntriesOf(Map.of(
                        "event",
                        "transaction",
                        "operation",
                        "ISSUE_POLICY",
                        "outcome",
                        "COMMITTED",
                        "transaction",
                        1,
                        "agentId",
                        "agent-a",
                        "quoteId",
                        QUOTE,
                        "policyId",
                        POLICY,
                        "movementIds",
                        List.of(MOVEMENT),
                        "idempotencyKey",
                        KEY));
    }

    @Test
    void S15_AC1_a_quote_has_its_id_and_no_key() {
        transaction.execute(_ -> log.inTransaction(
                com.northgate.quoting.port.OperationLog.Operation.CREATE_QUOTE, QUOTE, () -> "answer"));

        assertThat(onlyLine(Level.INFO))
                .containsEntry("operation", "CREATE_QUOTE")
                .containsEntry("outcome", "COMMITTED")
                .containsEntry("quoteId", QUOTE)
                .doesNotContainKeys("idempotencyKey", "policyId", "movementIds", "errorCode", "replayed");
    }

    @Test
    void S15_AC1_the_movements_of_the_line_cannot_be_changed_afterwards() {
        var movements = new ArrayList<>(List.of(MOVEMENT));

        issue(ids -> {
            ids.policy(POLICY);
            ids.movements(movements);
            movements.clear();
            return "answer";
        });

        assertThat(onlyLine(Level.INFO)).containsEntry("movementIds", List.of(MOVEMENT));
    }

    @ParameterizedTest
    @CsvSource({"RULE, INFO", "NOT_FOUND, INFO", "CONFLICT, WARN", "STALE, WARN"})
    void S15_AC2_a_rejection_is_rolled_back_with_its_code_and_no_movements(ViolationKind kind, String level) {
        var violation = new Violation(kind);

        assertThatThrownBy(() -> issue(ids -> {
                    stored(ids);
                    throw violation;
                }))
                .isSameAs(violation);

        assertThat(onlyLine(Level.toLevel(level)))
                .containsEntry("outcome", "ROLLED_BACK")
                .containsEntry("errorCode", "SOMETHING")
                .containsEntry("policyId", POLICY)
                .doesNotContainKey("movementIds");
    }

    @Test
    void S15_AC3_a_failure_before_the_commit_is_rolled_back_without_a_code_also_if_the_rollback_is_lost() {
        rollbackFailure = new TransactionSystemException("connection lost");

        assertThatThrownBy(() -> issue(_ -> {
                    throw new IllegalStateException("no lock");
                }))
                .isSameAs(rollbackFailure);

        assertThat(onlyLine(Level.WARN)).containsEntry("outcome", "ROLLED_BACK").doesNotContainKey("errorCode");
    }

    @Test
    void S15_AC3_a_failed_commit_is_unknown_with_its_ids_also_when_spring_reports_a_rollback() {
        // A runtime exception of the commit makes Spring roll back and report it.
        commitFailure = new IllegalStateException("answer lost");

        assertThatThrownBy(() -> issue(TransactionLogTest::stored)).isSameAs(commitFailure);

        assertThat(onlyLine(Level.WARN))
                .containsEntry("outcome", "UNKNOWN")
                .containsEntry("policyId", POLICY)
                .containsEntry("movementIds", List.of(MOVEMENT));
    }

    @Test
    void S15_AC3_a_commit_without_an_answer_is_unknown() {
        commitFailure = new TransactionSystemException("no answer");

        assertThatThrownBy(() -> issue(TransactionLogTest::stored)).isSameAs(commitFailure);

        assertThat(onlyLine(Level.WARN)).containsEntry("outcome", "UNKNOWN");
    }

    @Test
    void S15_AC4_the_transactions_of_one_request_are_counted_and_a_replay_says_so() {
        RequestContextHolder.setRequestAttributes(new ServletRequestAttributes(new MockHttpServletRequest()));

        issue(TransactionLogTest::stored);
        issue(ids -> {
            ids.policy(POLICY);
            ids.replayed();
            return "answer";
        });

        assertThat(lines.list)
                .extracting(line -> fields(line).get("transaction"))
                .containsExactly(1, 2);
        assertThat(fields(lines.list.getLast())).containsEntry("replayed", true);
        assertThat(fields(lines.list.getFirst())).doesNotContainKey("replayed");
    }

    @Test
    void S15_AC2_a_second_search_for_a_key_that_finds_nothing_has_no_line() {
        issue(ids -> {
            ids.quote(QUOTE);
            return "nothing";
        });

        assertThat(lines.list).isEmpty();

        // The same search, which now finds the policy.
        issue(ids -> {
            ids.quote(QUOTE);
            ids.policy(POLICY);
            return "found";
        });

        assertThat(onlyLine(Level.INFO)).containsEntry("policyId", POLICY);
    }
}
