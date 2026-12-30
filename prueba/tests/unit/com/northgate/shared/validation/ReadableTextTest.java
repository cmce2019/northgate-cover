package com.northgate.shared.validation;

import static org.assertj.core.api.Assertions.assertThat;

import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class ReadableTextTest {
    record Three(@MaxCharacters(3) String text) {}

    @ParameterizedTest
    @ValueSource(ints = {0x09, 0x20, 0xA0, 0x1680, 0x2007, 0x2028, 0x202F, 0x3000})
    void S17_AC1_a_space_of_any_kind_is_removed_from_both_ends(int space) {
        String around = Character.toString(space);

        assertThat(ReadableText.of(around + around + "A" + around + "B" + around))
                .isEqualTo("A" + around + "B");
    }
}
