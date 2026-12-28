package com.northgate.app.error;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.validation.Validation;
import jakarta.validation.Validator;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

/** Each module has its own copy of the rule of a text. Nothing else holds them together. */
class ReadableTextCopiesTest {

    private static final Validator VALIDATOR =
            Validation.buildDefaultValidatorFactory().getValidator();

    private record Quoting(
            @com.northgate.quoting.validation.MaxCharacters(2)
            String text) {}

    private record Policy(
            @com.northgate.policy.validation.MaxCharacters(2)
            String text) {}

    @Test
    void S17_AC1_both_copies_treat_every_character_the_same() {
        List<String> different = new ArrayList<>();
        for (int character = 0; character <= Character.MAX_CODE_POINT; character++) {
            String one = Character.toString(character);
            for (String text : List.of(one, "a" + one + "b", one + "a" + one)) {
                if (!com.northgate.quoting.validation.ReadableText.of(text)
                        .equals(com.northgate.policy.validation.ReadableText.of(text))) {
                    different.add("U+%04X".formatted(character));
                }
            }
        }

        assertThat(different).isEmpty();
    }

    @Test
    void S17_AC2_both_copies_count_the_same() {
        String emoji = Character.toString(0x1F600);
        for (String text : List.of("", "a", emoji + emoji, "abc", emoji + emoji + emoji, "a\uD800", "ab\uD800")) {
            assertThat(VALIDATOR.validate(new Policy(text)).size())
                    .as(text)
                    .isEqualTo(VALIDATOR.validate(new Quoting(text)).size());
        }
    }
}
