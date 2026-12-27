package com.northgate.shared;

/** The reason of a change, or the comment of a review: somebody has to be able to read why it happened. */
public final class Explanation {

    private Explanation() {}

    /**
     * Not a {@link BusinessRuleViolation}: the API never lets such a text arrive, so one that does is a defect.
     *
     * @throws IllegalArgumentException with {@code null} or a blank text
     */
    public static void require(String text) {
        if (text == null || text.isBlank()) {
            throw new IllegalArgumentException("A reason or comment is required");
        }
    }
}
