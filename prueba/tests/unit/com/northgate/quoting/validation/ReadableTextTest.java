package com.northgate.quoting.validation;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.validation.Validation;
import jakarta.validation.Validator;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

class ReadableTextTest {

    private static final Validator VALIDATOR =
            Validation.buildDefaultValidatorFactory().getValidator();

    record Three(@MaxCharacters(3) String text) {}

    @ParameterizedTest
    @ValueSource(ints = {0x09, 0x20, 0xA0, 0x1680, 0x2007, 0x2028, 0x202F, 0x3000})
    void S17_AC1_a_space_of_any_kind_is_removed_from_both_ends(int space) {
        String around = Character.toString(space);

        assertThat(ReadableText.of(around + around + "A" + around + "B" + around))
                .isEqualTo("A" + around + "B");
    }

    @ParameterizedTest
    @ValueSource(
            ints = {
                0xAD, 0x600, 0x6DD, 0x200B, 0x2060, 0xFEFF, 0x13430, 0xE007F, 0x34F, 0x115F, 0x1160, 0x17B4, 0x17B5,
                0x180B, 0x180D, 0x180F, 0x2800, 0x3164, 0xFFA0, 0xFE00, 0xFE0F, 0xE0100, 0xE01EF
            })
    void S17_AC1_a_text_of_characters_that_nobody_can_see_is_empty_and_stays_as_it_is_beside_a_letter(int invisible) {
        String unseen = Character.toString(invisible);

        assertThat(ReadableText.of(unseen + " \u00a0" + unseen)).isEmpty();
        assertThat(ReadableText.of(unseen + "A")).isEqualTo(unseen + "A");
        assertThat(ReadableText.of("A" + unseen)).isEqualTo("A" + unseen);
    }

    /** The neighbours of the fixed list, and what another check has to see: control characters and half a pair. */
    @ParameterizedTest
    @ValueSource(
            ints = {
                0x00, 0x07, 0x85, 0x34E, 0x350, 0x115E, 0x1161, 0x17B3, 0x17B6, 0x180A, 0x1810, 0x27FF, 0x2801, 0x3163,
                0x3165, 0xFDFF, 0xFE10, 0xFF9F, 0xFFA1, 0xD800, 0xE00FF, 0xE01F0
            })
    void S17_AC1_any_other_character_is_left_alone(int other) {
        assertThat(ReadableText.of("\u200B" + Character.toString(other)))
                .isEqualTo("\u200B" + Character.toString(other));
    }

    @Test
    void S17_AC1_a_missing_text_stays_missing() {
        assertThat(ReadableText.of(null)).isNull();
        assertThat(ReadableText.of(" ")).isEmpty();
    }

    @Test
    void S17_AC2_the_limit_counts_a_character_of_two_utf_16_units_once() {
        String emoji = Character.toString(0x1F600);

        assertThat(VALIDATOR.validate(new Three(emoji.repeat(3)))).isEmpty();
        assertThat(VALIDATOR.validate(new Three(emoji.repeat(4)))).hasSize(1);
        assertThat(VALIDATOR.validate(new Three(null))).isEmpty();
    }
}
