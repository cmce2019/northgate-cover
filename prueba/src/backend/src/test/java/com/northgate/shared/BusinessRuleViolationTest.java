package com.northgate.shared;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.HashMap;
import java.util.Map;
import org.junit.jupiter.api.Test;

class BusinessRuleViolationTest {

    private static final class Violation extends BusinessRuleViolation {
        Violation(String field, Map<String, String> params) {
            super("POLICY_CANCELLED", ViolationKind.RULE, "The policy is cancelled.", field, params);
        }
    }

    @Test
    void NFR2_AC1_keeps_what_the_error_answer_needs() {
        var violation = new Violation("effectiveDate", Map.of("from", "2027-01-01"));

        assertThat(violation.code()).isEqualTo("POLICY_CANCELLED");
        assertThat(violation.kind()).isEqualTo(ViolationKind.RULE);
        assertThat(violation.getMessage()).isEqualTo("The policy is cancelled.");
        assertThat(violation.field()).contains("effectiveDate");
        assertThat(violation.params()).containsExactly(Map.entry("from", "2027-01-01"));
    }

    @Test
    void NFR2_AC1_params_are_an_immutable_copy() {
        var source = new HashMap<String, String>();
        var violation = new Violation(null, source);
        source.put("late", "value");

        assertThat(violation.field()).isEmpty();
        assertThat(violation.params()).isEmpty();
        assertThatThrownBy(() -> violation.params().put("a", "b")).isInstanceOf(UnsupportedOperationException.class);
    }
}
