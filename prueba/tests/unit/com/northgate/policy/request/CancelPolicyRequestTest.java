package com.northgate.policy.request;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.app.error.ClientErrors;
import jakarta.validation.Valid;
import jakarta.validation.Validation;
import jakarta.validation.Validator;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

class CancelPolicyRequestTest {

    private static final Validator VALIDATOR =
            Validation.buildDefaultValidatorFactory().getValidator();

    private static List<String> wrong(CancelPolicyRequest request) {
        return VALIDATOR.validate(request).stream()
                .map(violation -> violation.getPropertyPath().toString())
                .distinct()
                .toList();
    }

    @Test
    void R04_AC6_the_reason_loses_its_outer_spaces_before_its_length_is_checked() {
        var request = new CancelPolicyRequest("2027-06-24", "  " + "r".repeat(500) + "  ");

        assertThat(request.reason()).isEqualTo("r".repeat(500));
        assertThat(wrong(request)).isEmpty();
        assertThat(wrong(new CancelPolicyRequest("2027-06-24", "r".repeat(501))))
                .containsExactly("reason");
        assertThat(wrong(new CancelPolicyRequest("2027-06-24", "a\u0000b"))).containsExactly("reason");
    }

    @Test
    void R04_AC6_every_missing_or_unreadable_field_is_named() {
        assertThat(wrong(new CancelPolicyRequest(null, null))).containsExactlyInAnyOrder("effectiveDate", "reason");
        assertThat(wrong(new CancelPolicyRequest("2027-02-30", "   ")))
                .containsExactlyInAnyOrder("effectiveDate", "reason");
    }

    @RestController
    static class Cancellations {
        @PostMapping("/change")
        void change(@Valid @RequestBody CancelPolicyRequest request) {}
    }

    /** The wrong fields, each with the code that the client gets. */
    private static List<String> answered(String reason) throws Exception {
        return ClientErrors.wrongFields(
                ClientErrors.inFrontOf(new Cancellations()), "/change", new CancelPolicyRequest("2027-06-24", reason));
    }

    @Test
    void S17_AC1_a_reason_that_nobody_can_see_is_required_and_spaces_at_its_ends_are_removed() throws Exception {
        assertThat(answered("\u200b\u00a0\u2800")).containsExactly("reason REQUIRED");
        assertThat(answered("\u00a0A\u200b\u00a0")).isEmpty();
        assertThat(new CancelPolicyRequest("2027-06-24", "\u00a0Why\u00a0").reason())
                .isEqualTo("Why");
    }

    @Test
    void S17_AC2_a_reason_has_at_most_500_characters_and_not_utf_16_units() throws Exception {
        String emoji = Character.toString(0x1F600);

        assertThat(answered(emoji.repeat(500))).isEmpty();
        assertThat(answered(emoji.repeat(501))).containsExactly("reason TOO_LONG");
    }

    @Test
    void S17_AC3_half_a_character_in_a_reason_is_an_invalid_format() throws Exception {
        assertThat(answered("Why\n\ud83d\ude00")).isEmpty();
        assertThat(answered("Why\ud800")).containsExactly("reason INVALID_FORMAT");
    }
}
