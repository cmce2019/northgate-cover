package com.northgate.policy.request;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.app.error.ClientErrors;
import com.northgate.policy.validation.IfMatch;
import com.northgate.shared.Money;
import jakarta.validation.Valid;
import jakarta.validation.Validation;
import jakarta.validation.Validator;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

class EndorsePolicyRequestTest {

    private static final Validator VALIDATOR =
            Validation.buildDefaultValidatorFactory().getValidator();

    private static List<String> wrong(EndorsePolicyRequest request) {
        return VALIDATOR.validate(request).stream()
                .map(violation -> violation.getPropertyPath().toString())
                .distinct()
                .toList();
    }

    @Test
    void R03_AC7_the_reason_loses_its_outer_spaces_before_its_length_is_checked() {
        var request = new EndorsePolicyRequest("600000", "2027-06-24", "  " + "r".repeat(500) + "  ");

        assertThat(request.reason()).isEqualTo("r".repeat(500));
        assertThat(wrong(request)).isEmpty();
        assertThat(wrong(new EndorsePolicyRequest("600000", "2027-06-24", "r".repeat(501))))
                .containsExactly("reason");
    }

    @Test
    void S31_AC5_an_amount_loses_its_outer_spaces_but_not_a_space_that_cannot_break_a_line() {
        var spaced = new EndorsePolicyRequest("  600000\t\n", "2027-06-24", "Why");

        assertThat(wrong(spaced)).isEmpty();
        assertThat(spaced.insuredValueAmount()).isEqualTo(Money.of("600000.00"));
        assertThat(wrong(new EndorsePolicyRequest("\u00a0600000", "2027-06-24", "Why")))
                .containsExactly("insuredValue");
        assertThat(wrong(new EndorsePolicyRequest("600 000", "2027-06-24", "Why")))
                .containsExactly("insuredValue");
    }

    @Test
    void R03_AC7_line_breaks_and_tabs_are_accepted_and_other_control_characters_are_not() {
        assertThat(wrong(new EndorsePolicyRequest("1.5", "2027-06-24", "a\r\n\tb")))
                .isEmpty();
        assertThat(wrong(new EndorsePolicyRequest("1.5", "2027-06-24", "a\u0000b")))
                .containsExactly("reason");
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            value = {
                "600000.001|2027-06-24|insuredValue",
                "600,000|2027-06-24|insuredValue",
                "-1|2027-06-24|insuredValue",
                "1e5|2027-06-24|insuredValue",
                "1|2027-02-30|effectiveDate",
                "1|24/06/2027|effectiveDate",
                "1|+12027-06-24|effectiveDate"
            })
    void R03_AC7_an_amount_or_date_that_cannot_be_read_is_wrong(String value, String date, String field) {
        assertThat(wrong(new EndorsePolicyRequest(value, date, "Why"))).containsExactly(field);
    }

    @Test
    void R03_AC7_every_missing_field_is_named() {
        assertThat(wrong(new EndorsePolicyRequest(null, null, null)))
                .containsExactlyInAnyOrder("insuredValue", "effectiveDate", "reason");
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            value = {"\"0\"|0", "\"1\"|1", "\"10\"|10", "\"999999999999999999\"|999999999999999999"})
    void R03_AC4_a_quoted_revision_is_read(String header, long revision) {
        assertThat(IfMatch.revision(header)).isEqualTo(revision);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "0",
                "1",
                "W/\"1\"",
                "*",
                "",
                "\"\"",
                "\"01\"",
                "\"+1\"",
                "\"-1\"",
                "\"1",
                "\"1\", \"0\"",
                "\"one\"",
                "\"99999999999999999999\""
            })
    void R03_AC4_any_other_text_is_a_revision_that_no_policy_has(String header) {
        assertThat(IfMatch.revision(header)).isNegative();
    }

    @RestController
    static class Changes {
        @PostMapping("/change")
        void change(@Valid @RequestBody EndorsePolicyRequest request) {}
    }

    /** The wrong fields, each with the code that the client gets. */
    private static List<String> answered(String reason) throws Exception {
        return ClientErrors.wrongFields(
                ClientErrors.inFrontOf(new Changes()),
                "/change",
                new EndorsePolicyRequest("600000", "2027-06-24", reason));
    }

    @Test
    void S17_AC1_a_reason_that_nobody_can_see_is_required_and_spaces_at_its_ends_are_removed() throws Exception {
        assertThat(answered("\u200b\u00a0\u2800")).containsExactly("reason REQUIRED");
        assertThat(answered("\u00a0A\u200b\u00a0")).isEmpty();
        assertThat(new EndorsePolicyRequest("600000", "2027-06-24", "\u00a0Why\u00a0").reason())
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
