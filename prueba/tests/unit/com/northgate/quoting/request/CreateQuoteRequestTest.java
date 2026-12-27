package com.northgate.quoting.request;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.shared.Money;
import jakarta.validation.Validation;
import jakarta.validation.Validator;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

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
}
