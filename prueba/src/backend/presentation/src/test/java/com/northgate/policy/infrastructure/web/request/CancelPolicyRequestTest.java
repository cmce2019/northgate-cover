package com.northgate.policy.infrastructure.web.request;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.validation.Validation;
import jakarta.validation.Validator;
import java.util.List;
import org.junit.jupiter.api.Test;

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
}
