package com.northgate.acceptance;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.util.List;
import org.junit.jupiter.api.Test;

/** The check of the examples of S37_AC6 finds each kind of example that would show nothing. */
class EveryValueAcceptanceTest {

    private record Part(String name, boolean first, boolean second) {}

    private record Whole(String name, BigDecimal amount, List<Part> parts) {}

    private static Whole whole(String name, String amount, Part... parts) {
        return new Whole(name, new BigDecimal(amount), List.of(parts));
    }

    @Test
    void S37_AC6_an_example_with_another_value_in_every_field_is_accepted() {
        assertThat(EveryValue.problemsOf(whole("a", "1.10", new Part("b", true, false), new Part("c", false, true)))).isEmpty();
        assertThat(EveryValue.problemsOf(whole("a", "1.10", new Part("b", true, false)),
                whole("a", "1.10", new Part("b", false, true)))).isEmpty();
    }

    @Test
    void S37_AC6_a_field_without_a_value_is_named() {
        assertThat(EveryValue.problemsOf(whole(null, "1.10", new Part("b", true, false), new Part(null, false, true))))
                .containsExactly("Whole.name is null", "Whole.parts[1].name is null");
        assertThat(EveryValue.problemsOf(whole("a", "1.10"))).containsExactly("Whole.parts is empty");
    }

    @Test
    void S37_AC6_two_fields_with_the_same_value_are_named() {
        assertThat(EveryValue.problemsOf(whole("a", "1.10", new Part("a", true, false), new Part("c", false, true))))
                .containsExactly("Whole.name and Whole.parts[0].name are equal");

        record Amounts(BigDecimal one, BigDecimal other) {}
        assertThat(EveryValue.problemsOf(new Amounts(new BigDecimal("1.1"), new BigDecimal("1.10"))))
                .containsExactly("Amounts.one and Amounts.other are equal");
    }

    @Test
    void S37_AC6_a_boolean_that_never_changes_or_is_always_the_same_as_another_is_named() {
        assertThat(EveryValue.problemsOf(whole("a", "1.10", new Part("b", true, false), new Part("c", true, true))))
                .containsExactly("Whole.parts[].first is always true");
        assertThat(EveryValue.problemsOf(whole("a", "1.10", new Part("b", true, true), new Part("c", false, false))))
                .containsExactly("Whole.parts[].first and Whole.parts[].second are always equal");
    }
}
