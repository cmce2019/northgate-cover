package com.northgate.quoting.request;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.params.provider.Arguments.arguments;

import com.northgate.app.error.ClientErrors;
import jakarta.validation.Valid;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

class ReviewQuoteRequestTest {

    @RestController
    static class Reviews {
        @PostMapping("/review")
        void review(@Valid @RequestBody ReviewQuoteRequest request) {}
    }

    private final MockMvc mvc = ClientErrors.inFrontOf(new Reviews());

    /** The wrong fields, each with the code that the client gets. */
    private List<String> wrong(String decision, String comment) throws Exception {
        Map<String, String> body = new HashMap<>();
        body.put("decision", decision);
        body.put("comment", comment);
        return ClientErrors.wrongFields(mvc, "/review", body);
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"   "})
    void R07_AC5_both_fields_are_required(String value) throws Exception {
        assertThat(wrong(value, value)).containsExactly("comment REQUIRED", "decision REQUIRED");
    }

    @ParameterizedTest
    @ValueSource(strings = {"MAYBE", "approved"})
    void R07_AC5_a_decision_is_one_of_two_words(String decision) throws Exception {
        assertThat(wrong(decision, "Good")).containsExactly("decision INVALID_VALUE");
        assertThat(wrong("APPROVED", "Good")).isEmpty();
        assertThat(wrong("REJECTED", "Good")).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({"500, ", "501, comment TOO_LONG"})
    void R07_AC5_the_length_counts_after_trimming(int length, String problem) throws Exception {
        String comment = "  \n" + "c".repeat(length) + "\t  ";

        assertThat(new ReviewQuoteRequest("REJECTED", comment).comment()).hasSize(length);
        assertThat(wrong("REJECTED", comment)).isEqualTo(problem == null ? List.of() : List.of(problem));
    }

    /** Line breaks and tabs are the only control characters that a comment may have. */
    static Stream<Arguments> comments() {
        List<String> refused = List.of("comment INVALID_FORMAT");
        return Stream.of(
                arguments("a\u0000b", refused),
                arguments("a\u0007b", refused),
                arguments("a\u001fb", refused),
                arguments("a\u007fb", refused),
                arguments("a\n\u001bb", refused),
                arguments("one\ntwo", List.of()),
                arguments("one\r\ntwo", List.of()),
                arguments("one\ttwo", List.of()));
    }

    @ParameterizedTest
    @MethodSource("comments")
    void R07_AC5_checks_the_characters(String comment, List<String> problems) throws Exception {
        assertThat(wrong("APPROVED", comment)).isEqualTo(problems);
    }

    @Test
    void S17_AC1_a_comment_that_nobody_can_see_is_required_and_spaces_at_its_ends_are_removed() throws Exception {
        assertThat(wrong("APPROVED", "\u200b\u00a0\u2800")).containsExactly("comment REQUIRED");
        assertThat(wrong("APPROVED", "\u00a0A\u200b\u00a0")).isEmpty();
        assertThat(new ReviewQuoteRequest("APPROVED", "\u00a0Good\u00a0").comment())
                .isEqualTo("Good");
    }

    @Test
    void S17_AC2_a_comment_has_at_most_500_characters_and_not_utf_16_units() throws Exception {
        String emoji = Character.toString(0x1F600);

        assertThat(wrong("APPROVED", emoji.repeat(500))).isEmpty();
        assertThat(wrong("APPROVED", emoji.repeat(501))).containsExactly("comment TOO_LONG");
    }

    @Test
    void S17_AC3_half_a_character_in_a_comment_is_an_invalid_format() throws Exception {
        assertThat(wrong("APPROVED", "Good\n\ud83d\ude00")).isEmpty();
        assertThat(wrong("APPROVED", "Good\udc00")).containsExactly("comment INVALID_FORMAT");
    }
}
