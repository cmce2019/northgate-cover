package com.northgate.policy.validation;

import java.util.stream.Stream;

/**
 * A text that an agent writes, as it is checked, stored and answered (S17): without the spaces of any kind at its ends,
 * and empty when nobody could see what is left. A copy of the one of quoting, as {@code IsoDate}.
 */
public final class ReadableText {

    /** Characters that nobody can see and that Java has no name for, each range with its first and last one. */
    private static final int[][] UNNAMED = {
        {0x034F, 0x034F},
        {0x115F, 0x1160},
        {0x17B4, 0x17B5},
        {0x180B, 0x180D},
        {0x180F, 0x180F},
        {0x2800, 0x2800},
        {0x3164, 0x3164},
        {0xFE00, 0xFE0F},
        {0xFFA0, 0xFFA0},
        {0xE0100, 0xE01EF}
    };

    private ReadableText() {}

    /** A missing text stays missing. */
    public static String of(String text) {
        if (text == null) {
            return null;
        }
        // Every space is one UTF-16 unit, and half a pair is not a space.
        int start = 0;
        int end = text.length();
        while (start < end && isSpace(text.charAt(start))) {
            start++;
        }
        while (end > start && isSpace(text.charAt(end - 1))) {
            end--;
        }
        String inside = text.substring(start, end);
        return inside.codePoints().allMatch(ReadableText::isUnseen) ? "" : inside;
    }

    private static boolean isSpace(int character) {
        return Character.isWhitespace(character) || Character.isSpaceChar(character);
    }

    private static boolean isUnseen(int character) {
        return isSpace(character)
                || Character.getType(character) == Character.FORMAT
                || Stream.of(UNNAMED).anyMatch(range -> character >= range[0] && character <= range[1]);
    }
}
