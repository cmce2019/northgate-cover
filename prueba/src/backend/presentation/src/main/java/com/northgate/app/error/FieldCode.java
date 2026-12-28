package com.northgate.app.error;

/**
 * What is wrong with one field. The messages are fixed, so they are English whatever the client asks for, and never
 * repeat what it sent. The order matters: a field that breaks several constraints gets the first one.
 */
enum FieldCode {
    REQUIRED("Is required."),
    TOO_LONG("Is too long."),
    INVALID_FORMAT("Has an invalid format."),
    INVALID_VALUE("Is not a valid value."),
    OUT_OF_RANGE("Is out of range.");

    private final String message;

    FieldCode(String message) {
        this.message = message;
    }

    String message() {
        return message;
    }

    static FieldCode ofConstraint(String constraint) {
        return switch (constraint) {
            case "NotBlank", "NotNull" -> REQUIRED;
            case "Size", "MaxCharacters" -> TOO_LONG;
            case "Pattern" -> INVALID_FORMAT;
            case "Min", "Max" -> OUT_OF_RANGE;
            case null, default -> INVALID_VALUE;
        };
    }
}
