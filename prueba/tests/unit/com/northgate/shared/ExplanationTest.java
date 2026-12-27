package com.northgate.shared;

import static org.assertj.core.api.Assertions.assertThatCode;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullSource;
import org.junit.jupiter.params.provider.ValueSource;

class ExplanationTest {

    @ParameterizedTest
    @NullSource
    @ValueSource(strings = {"", "  ", "\t\n"})
    void S40_AC1_refuses_an_empty_text_and_accepts_one_with_spaces_around(String text) {
        assertThatCode(() -> Explanation.require("  New stock  ")).doesNotThrowAnyException();

        assertThatThrownBy(() -> Explanation.require(text)).isInstanceOf(IllegalArgumentException.class);
    }
}
