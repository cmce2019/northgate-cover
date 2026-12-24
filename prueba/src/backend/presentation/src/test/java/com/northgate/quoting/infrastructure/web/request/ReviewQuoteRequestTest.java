package com.northgate.quoting.infrastructure.web.request;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.validation.Validation;
import jakarta.validation.Validator;
import java.util.List;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;

class ReviewQuoteRequestTest {

    private static final Validator VALIDATOR =
            Validation.buildDefaultValidatorFactory().getValidator();

    private static List<String> broken(String decision, String comment) {
        return VALIDATOR.validate(new ReviewQuoteRequest(decision, comment)).stream()
                .map(violation -> violation.getPropertyPath() + " "
                        + violation
                                .getConstraintDescriptor()
                                .getAnnotation()
                                .annotationType()
                                .getSimpleName())
                .sorted()
                .toList();
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(strings = {"   "})
    void R07_AC5_both_fields_are_required(String value) {
        assertThat(broken(value, value)).contains("comment NotBlank", "decision NotBlank");
    }

    @ParameterizedTest
    @ValueSource(strings = {"MAYBE", "approved"})
    void R07_AC5_a_decision_is_one_of_two_words(String decision) {
        assertThat(broken(decision, "Good")).containsExactly("decision KnownDecision");
    }

    @ParameterizedTest
    @ValueSource(strings = {"a\u0000b", "a\u0007b", "a\u001fb", "a\u007fb", "a\n\u001bb"})
    void R07_AC5_a_comment_has_no_control_characters(String comment) {
        assertThat(broken("APPROVED", comment)).containsExactly("comment Pattern");
    }

    @ParameterizedTest
    @ValueSource(ints = {500, 501})
    void R07_AC5_the_length_counts_after_trimming(int length) {
        var request = new ReviewQuoteRequest("REJECTED", "  \n" + "c".repeat(length) + "\t  ");

        assertThat(request.comment()).hasSize(length);
        assertThat(broken(request.decision(), request.comment()))
                .isEqualTo(length > 500 ? List.of("comment Size") : List.of());
    }

    @ParameterizedTest
    @ValueSource(strings = {"one\ntwo", "one\r\ntwo", "one\ttwo"})
    void R07_AC5_line_breaks_and_tabs_are_accepted(String comment) {
        assertThat(broken("APPROVED", comment)).isEmpty();
    }
}
