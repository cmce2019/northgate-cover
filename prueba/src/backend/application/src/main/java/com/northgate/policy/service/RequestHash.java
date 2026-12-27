package com.northgate.policy.application.service;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HexFormat;

/** Tells whether two requests ask for the same thing, whatever the spaces or the order of their text. */
final class RequestHash {

    private RequestHash() {}

    /** SHA-256 of the values, each with its length, so that one value cannot imitate two. */
    static String of(String operation, String... values) {
        var text = new StringBuilder();
        append(text, operation);
        for (String value : values) {
            append(text, value);
        }
        try {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            return HexFormat.of().formatHex(digest.digest(text.toString().getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException("Every Java has SHA-256", e);
        }
    }

    private static void append(StringBuilder text, String value) {
        text.append(value.length()).append(':').append(value);
    }
}
