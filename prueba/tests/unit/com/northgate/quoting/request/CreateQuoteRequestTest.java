package com.northgate.quoting.request;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.app.error.ClientErrors;
import com.northgate.shared.Money;
import jakarta.validation.Valid;
import jakarta.validation.Validation;
import jakarta.validation.Validator;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;

class CreateQuoteRequestTest {

    private static final Validator VALIDATOR =
            Validation.buildDefaultValidatorFactory().getValidator();

    private static CreateQuoteRequest request(String insuredValue) {
        return new CreateQuoteRequest("Corner Shop", "OFFICE", insuredValue, "2027-06-24");
    }

    @Test
    void S31_AC5_an_amount_loses_its_outer_spaces_before_it_is_checked() {
        CreateQuoteRequest spaced = request("  600000 \t");

        assertThat(VALIDATOR.validate(spaced)).isEmpty();
        assertThat(spaced.toDomain().insuredValue()).isEqualTo(Money.of("600000.00"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"\u00a0600000", "600000\u00a0", "600 000", "600,000.00", "\u20ac600000"})
    void S31_AC5_nothing_else_is_corrected(String insuredValue) {
        assertThat(VALIDATOR.validate(request(insuredValue)))
                .extracting(violation -> violation.getPropertyPath().toString())
                .containsExactly("insuredValue");
    }

    @RestController
    static class Quotes {
        @PostMapping("/quotes")
        void create(@Valid @RequestBody CreateQuoteRequest request) {}
    }

    /** One wrong value among right ones, and the code that the client gets for it. */
    @ParameterizedTest
    @CsvSource(
            nullValues = "missing",
            value = {
                "businessName, missing, REQUIRED",
                "businessName, '  ', REQUIRED",
                "businessName, 'Corner\tShop', INVALID_FORMAT",
                "businessType, missing, REQUIRED",
                "businessType, BAKERY, INVALID_VALUE",
                "businessType, office, INVALID_VALUE",
                "insuredValue, missing, REQUIRED",
                "insuredValue, abc, INVALID_FORMAT",
                "insuredValue, -600000, INVALID_FORMAT",
                "insuredValue, 600000.001, INVALID_FORMAT",
                "insuredValue, 1234567890, INVALID_FORMAT",
                "startDate, missing, REQUIRED",
                "startDate, 2027-02-30, INVALID_VALUE"
            })
    void R01_AC5_a_wrong_value_is_named_with_its_code(String field, String value, String code) throws Exception {
        assertThat(wrong(Map.of())).isEmpty();
        assertThat(wrong(Collections.singletonMap(field, value))).containsExactly(field + " " + code);
    }

    @ParameterizedTest
    @CsvSource({"200, ", "201, businessName TOO_LONG"})
    void R01_AC5_a_name_has_at_most_200_characters_without_the_outer_spaces(int length, String problem)
            throws Exception {
        assertThat(wrong(Map.of("businessName", " " + "n".repeat(length) + " ")))
                .isEqualTo(problem == null ? List.of() : List.of(problem));
    }

    @Test
    void S17_AC1_a_name_that_nobody_can_see_is_required_and_spaces_at_its_ends_are_removed() throws Exception {
        assertThat(wrong(Map.of("businessName", "\u200b\u00a0\u2800"))).containsExactly("businessName REQUIRED");
        assertThat(wrong(Map.of("businessName", "\u00a0A\u200b\u00a0"))).isEmpty();
        assertThat(new CreateQuoteRequest("\u00a0Caf\u00e9\u00a0", "OFFICE", "600000", "2027-06-24").businessName())
                .isEqualTo("Caf\u00e9");
    }

    @Test
    void S17_AC2_a_name_has_at_most_200_characters_and_not_utf_16_units() throws Exception {
        String emoji = Character.toString(0x1F600);

        assertThat(wrong(Map.of("businessName", emoji.repeat(200)))).isEmpty();
        assertThat(wrong(Map.of("businessName", emoji.repeat(201)))).containsExactly("businessName TOO_LONG");
    }

    @Test
    void S17_AC3_half_a_character_in_a_name_is_an_invalid_format() throws Exception {
        assertThat(wrong(Map.of("businessName", "Corner \ud83d\ude00"))).isEmpty();
        assertThat(wrong(Map.of("businessName", "Corner\ud800Shop"))).containsExactly("businessName INVALID_FORMAT");
        assertThat(wrong(Map.of("businessName", "n".repeat(200) + "\ud800"))).containsExactly("businessName TOO_LONG");
    }

    private static List<String> wrong(Map<String, String> change) throws Exception {
        Map<String, String> body = new HashMap<>(Map.of(
                "businessName", "Corner Shop",
                "businessType", "OFFICE",
                "insuredValue", "600000.00",
                "startDate", "2027-06-24"));
        body.putAll(change);
        return ClientErrors.wrongFields(ClientErrors.inFrontOf(new Quotes()), "/quotes", body);
    }
}
