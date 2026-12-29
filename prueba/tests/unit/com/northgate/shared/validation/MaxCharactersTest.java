package com.northgate.shared.validation;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.validation.Validation;
import jakarta.validation.Validator;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class MaxCharactersTest {

    private static final Validator VALIDATOR =
            Validation.buildDefaultValidatorFactory().getValidator();

    record Two(@MaxCharacters(2) String text) {}

    /** The first and the second half of a pair, each alone. */
    @ParameterizedTest
    @ValueSource(chars = {'\uD800', '\uDC00'})
    void S17_AC2_half_of_a_pair_of_utf_16_units_counts_as_one_character(char half) {
        assertThat(VALIDATOR.validate(new Two("a" + half))).isEmpty();
        assertThat(VALIDATOR.validate(new Two("ab" + half))).hasSize(1);
    }
}
