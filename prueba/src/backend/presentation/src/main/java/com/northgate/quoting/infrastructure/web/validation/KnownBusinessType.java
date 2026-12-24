package com.northgate.quoting.infrastructure.web.validation;

import com.northgate.rating.api.BusinessType;
import jakarta.validation.Constraint;
import jakarta.validation.ConstraintValidator;
import jakarta.validation.ConstraintValidatorContext;
import jakarta.validation.Payload;
import java.lang.annotation.ElementType;
import java.lang.annotation.Retention;
import java.lang.annotation.RetentionPolicy;
import java.lang.annotation.Target;
import java.util.Arrays;

/** The text is the code of a business type. A missing value is left to {@code NotBlank}. */
@Target({ElementType.FIELD, ElementType.RECORD_COMPONENT})
@Retention(RetentionPolicy.RUNTIME)
@Constraint(validatedBy = KnownBusinessType.Validator.class)
public @interface KnownBusinessType {

    String message() default "Is not a business type.";

    Class<?>[] groups() default {};

    Class<? extends Payload>[] payload() default {};

    final class Validator implements ConstraintValidator<KnownBusinessType, String> {

        @Override
        public boolean isValid(String value, ConstraintValidatorContext context) {
            return value == null
                    || Arrays.stream(BusinessType.values())
                            .anyMatch(type -> type.name().equals(value));
        }
    }
}
