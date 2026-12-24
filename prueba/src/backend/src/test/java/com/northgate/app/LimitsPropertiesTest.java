package com.northgate.app;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class LimitsPropertiesTest {

    /** In the order of the record. */
    private static final List<String> NAMES = List.of(
            "connections",
            "connection-seconds",
            "lock-seconds",
            "transaction-seconds",
            "database-answer-seconds",
            "saves",
            "save-seconds");

    private static final List<Integer> DELIVERED = List.of(10, 2, 3, 5, 6, 5, 2);

    private static LimitsProperties limits(List<Integer> values) {
        return new LimitsProperties(
                values.get(0),
                values.get(1),
                values.get(2),
                values.get(3),
                values.get(4),
                values.get(5),
                values.get(6));
    }

    private static LimitsProperties with(String name, Integer value) {
        List<Integer> values = new ArrayList<>(DELIVERED);
        values.set(NAMES.indexOf(name), value);
        return limits(values);
    }

    @Test
    void S13_AC5_accepts_the_delivered_limits() {
        assertThatCode(() -> limits(DELIVERED)).doesNotThrowAnyException();
    }

    @ParameterizedTest(name = "{0}={1}")
    @CsvSource(
            nullValues = "missing",
            value = {
                "connections, missing", "connections, 0", "connections, -1",
                "connection-seconds, missing", "connection-seconds, 0", "connection-seconds, -1",
                "lock-seconds, missing", "lock-seconds, 0", "lock-seconds, -1",
                "transaction-seconds, missing", "transaction-seconds, 0", "transaction-seconds, -1",
                "database-answer-seconds, missing", "database-answer-seconds, 0", "database-answer-seconds, -1",
                "saves, missing", "saves, 0", "saves, -1",
                "save-seconds, missing", "save-seconds, 0", "save-seconds, -1"
            })
    void S13_AC5_names_a_missing_or_not_positive_limit(String name, Integer value) {
        assertThatThrownBy(() -> with(name, value)).hasMessageContaining("northgate.limits." + name + " ");
    }

    @ParameterizedTest
    @CsvSource({"10", "11"})
    void S13_AC5_saves_must_leave_a_connection(int saves) {
        assertThatThrownBy(() -> with("saves", saves))
                .hasMessageContaining("northgate.limits.saves ")
                .hasMessageContaining("northgate.limits.connections");
    }
}
