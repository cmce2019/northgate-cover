package com.northgate.quoting.infrastructure.web.validation;

import com.northgate.quoting.domain.model.ReviewDecision;
import jakarta.validation.Constraint;
import jakarta.validation.ConstraintValidator;
import jakarta.validation.ConstraintValidatorContext;
import jakarta.validation.Payload;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;
import java.util.Arrays;

/** The text is a review decision. A missing value is left to {@code NotBlank}. */
@Target({ElementType.FIELD, ElementType.RECORD_COMPONENT})
@Retention(RetentionPolicy.RUNTIME)
@Constraint(validatedBy = KnownDecision.Validator.class)
public @interface KnownDecision {

    String message() default "Is not a decision.";

    Class<?>[] groups() default {};

    Class<? extends Payload>[] payload() default {};

    final class Validator implements ConstraintValidator<KnownDecision, String> {

        @Override
        public boolean isValid(String value, ConstraintValidatorContext context) {
            return value == null
                    || Arrays.stream(ReviewDecision.values())
                            .anyMatch(decision -> decision.name().equals(value));
        }
    }
}
