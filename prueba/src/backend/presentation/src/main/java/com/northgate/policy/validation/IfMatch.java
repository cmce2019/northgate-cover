package com.northgate.policy.infrastructure.web.validation;

import java.util.regex.Pattern;

/** The header {@code If-Match} of a change of a policy. */
public final class IfMatch {

    /** The {@code ETag} as the API writes it. At most 18 digits fit in a {@code long}. */
    private static final Pattern REVISION = Pattern.compile("\"(0|[1-9]\\d{0,17})\"");

    private IfMatch() {}

    /**
     * The revision that the header names. Any other text names one that no policy has, and is not rejected here: "not
     * found" and "repeated key" come first.
     */
    public static long revision(String header) {
        var quoted = REVISION.matcher(header);
        return quoted.matches() ? Long.parseLong(quoted.group(1)) : -1;
    }
}
