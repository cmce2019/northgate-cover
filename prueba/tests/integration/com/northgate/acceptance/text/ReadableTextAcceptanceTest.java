package com.northgate.acceptance.text;

import static com.northgate.acceptance.text.TextApi.newKey;
import static com.northgate.acceptance.text.TextApi.outcome;
import static com.northgate.acceptance.text.TextApi.shown;
import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.Postgres;
import com.northgate.acceptance.text.TextApi.Kept;
import com.northgate.acceptance.text.TextApi.Place;
import com.northgate.app.NorthgateApplication;
import java.net.http.HttpResponse;
import java.time.Clock;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import java.util.stream.IntStream;
import java.util.stream.Stream;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.EnumSource.Mode;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.boot.test.web.server.LocalServerPort;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Primary;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * The four texts that an agent writes: a business name, the reasons of an endorsement and a cancellation, and the comment of a review
 * (S17). The running API on 23 December 2026, with a database of its own. The characters are escapes here, because nobody can see them.
 */
@SpringBootTest(
        classes = {NorthgateApplication.class, ReadableTextAcceptanceTest.FixedClock.class},
        webEnvironment = WebEnvironment.RANDOM_PORT)
class ReadableTextAcceptanceTest {

    private static final PostgreSQLContainer DATABASE = Postgres.create();

    /** Tab and line breaks, and every space of Unicode. */
    private static final int[][] SPACES = {
        {0x09, 0x0D}, {0x20, 0x20}, {0xA0, 0xA0}, {0x1680, 0x1680}, {0x2000, 0x200A}, {0x2028, 0x2029}, {0x202F, 0x202F},
        {0x205F, 0x205F}, {0x3000, 0x3000}
    };
    /**
     * Format characters, and the list of the story. The ones that people do see, such as U+0600, count too and are not tried here.
     */
    private static final int[][] INVISIBLE = {
        {0xAD, 0xAD}, {0x61C, 0x61C}, {0x180E, 0x180E}, {0x200B, 0x200F}, {0x202A, 0x202E}, {0x2060, 0x2064}, {0x2066, 0x206F},
        {0xFEFF, 0xFEFF}, {0xFFF9, 0xFFFB}, {0x1D173, 0x1D17A}, {0xE0001, 0xE0001}, {0xE0020, 0xE007F},
        {0x34F, 0x34F}, {0x115F, 0x1160}, {0x2800, 0x2800}, {0x3164, 0x3164}, {0xFFA0, 0xFFA0}, {0xFE00, 0xFE0F},
        {0x17B4, 0x17B5}, {0x180B, 0x180D}, {0x180F, 0x180F}, {0xE0100, 0xE01EF}
    };

    private static final String EMOJI = Character.toString(0x1F600);
    /** Man, woman and girl, joined with U+200D: one picture, five characters and eight UTF-16 units. */
    private static final String FAMILY = "\uD83D\uDC68\u200D\uD83D\uDC69\u200D\uD83D\uDC67";
    /** The flag of England: a black flag and six invisible characters. */
    private static final String ENGLAND = Stream.of(0x1F3F4, 0xE0067, 0xE0062, 0xE0065, 0xE006E, 0xE0067, 0xE007F)
            .map(Character::toString).collect(Collectors.joining());

    @LocalServerPort
    int port;

    private TextApi api;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        DATABASE.start();
        registry.add("spring.datasource.url", DATABASE::getJdbcUrl);
        registry.add("spring.datasource.username", DATABASE::getUsername);
        registry.add("spring.datasource.password", DATABASE::getPassword);
    }

    @AfterAll
    static void stop() {
        DATABASE.stop();
    }

    @BeforeEach
    void start() {
        api = new TextApi(port, DATABASE);
    }

    // S17_AC1

    @ParameterizedTest
    @EnumSource(Place.class)
    void S17_AC1_a_text_that_nobody_can_see_is_required(Place place) {
        List<String> texts = new ArrayList<>(Stream.concat(each(SPACES), each(INVISIBLE)).toList());
        texts.add("\u200B\u200B\u200B");
        texts.add(" \u00A0 ");
        texts.add(" \u200B\u00A0\u2800 \uFE0F\u3164\t\u2060 ");
        texts.add("\u200B \u200B");
        texts.add(each(INVISIBLE).collect(Collectors.joining()));

        assertRejected(place, texts, "REQUIRED");

        // One character that can be read is enough.
        for (String text : List.of("\u200BA", "A\u200B", "\u00A0A\u00A0")) {
            assertThat(outcome(api.send(place, api.newTarget(place), text))).as(shown(text)).isEqualTo("accepted");
        }
    }

    @ParameterizedTest
    @EnumSource(mode = Mode.EXCLUDE, names = {"ENDORSEMENT_PREVIEW", "CANCELLATION_PREVIEW"})
    void S17_AC1_every_space_at_the_ends_is_removed_and_what_is_inside_a_text_stays(Place place) {
        String spaces = each(SPACES).collect(Collectors.joining());
        Map<String, String> expected = new LinkedHashMap<>();
        expected.put("Caf\u00E9\u00A0", "Caf\u00E9");
        expected.put(spaces + "Corner Shop" + spaces, "Corner Shop");
        expected.put("\u00A0\u200BCorner Shop\u200B\u00A0", "\u200BCorner Shop\u200B");
        for (String unchanged : List.of("Corner\u00A0Shop", "Corner\u200BShop", "Corner Shop\u200B", "\u2800Corner Shop", FAMILY, ENGLAND,
                "\u2764\uFE0F",
                // A Japanese character with the selector U+E0100 of its form.
                "\u845B\uDB40\uDD00")) {
            expected.put(unchanged, unchanged);
        }

        expected.forEach((sent, text) -> assertThat(api.keep(place, sent)).as(shown(sent)).isEqualTo(Kept.as(text)));
    }

    @ParameterizedTest
    @EnumSource(names = {"ENDORSEMENT", "CANCELLATION"})
    void S17_AC1_the_same_change_with_and_without_a_space_at_the_end_is_a_repeat(Place place) {
        String policy = api.newTarget(place);
        String key = newKey();
        HttpResponse<String> first = api.send(place, policy, key, "New stock\u00A0");
        assertThat(outcome(first)).isEqualTo("accepted");
        assertThat(first.headers().allValues("Idempotency-Replayed")).isEmpty();
        String before = api.totals();

        HttpResponse<String> second = api.send(place, policy, key, "New stock");

        assertThat(outcome(second)).isEqualTo("accepted");
        assertThat(second.headers().allValues("Idempotency-Replayed")).containsExactly("true");
        assertThat(api.kept(place, second)).isEqualTo(Kept.as("New stock"));
        // U+200B at the end stays, so this is another text.
        assertThat(outcome(api.send(place, policy, key, "New stock\u200B"))).isEqualTo("422 IDEMPOTENCY_KEY_REUSED []");
        assertThat(api.totals()).isEqualTo(before);
    }

    // S17_AC2

    @ParameterizedTest
    @EnumSource(mode = Mode.EXCLUDE, names = {"ENDORSEMENT_PREVIEW", "CANCELLATION_PREVIEW"})
    void S17_AC2_the_limit_counts_characters_and_not_utf_16_units(Place place) {
        int limit = place.limit;
        String longest = EMOJI.repeat(limit);
        String families = FAMILY.repeat(limit / 5);
        // 101 emoji in a name.
        String overHalf = EMOJI.repeat(limit / 2 + 1);

        for (String text : List.of(overHalf, longest, families)) {
            assertThat(api.keep(place, text)).isEqualTo(Kept.as(text));
        }
        assertThat(api.keep(place, "\u00A0" + longest + "\u00A0")).as("spaces at the ends do not count").isEqualTo(Kept.as(longest));

        assertRejected(place, List.of(longest + EMOJI, longest + "a", families + "a", "a".repeat(limit + 1)), "TOO_LONG");
    }

    // S17_AC3

    @ParameterizedTest
    @EnumSource(mode = Mode.EXCLUDE, names = {"ENDORSEMENT_PREVIEW", "CANCELLATION_PREVIEW"})
    void S17_AC3_half_a_character_is_an_invalid_format_and_stores_nothing(Place place) {
        assertRejected(place, List.of("\uD800", "\uDBFF", "\uDC00", "\uDFFF", "Corner\uD800Shop", "Corner\uDC00Shop", "Corner Shop\uD83D",
                "\uDE00Corner Shop", " \uD800 ", "\u200B\uD800",
                // The halves of an emoji in the wrong order, and one half too many.
                "\uDE00\uD83D", "\uD83D\uD83D\uDE00", "\uD83D\uDE00\uDE00",
                // Only control characters: as before.
                "\u0000", "\u0007"), "INVALID_FORMAT");

        assertThat(api.keep(place, "Corner \uD83D\uDE00 Shop")).isEqualTo(Kept.as("Corner " + EMOJI + " Shop"));
    }

    /** Sends each text and names every one with another answer. */
    private void assertRejected(Place place, List<String> texts, String code) {
        String expected = "400 VALIDATION_FAILED [" + place.field + " " + code + "]";
        String target = api.newTarget(place);
        String before = api.totals();
        Map<String, String> wrong = new LinkedHashMap<>();
        for (String text : texts) {
            String outcome = outcome(api.send(place, target, text));
            if (!outcome.equals(expected)) {
                wrong.put(shown(text), outcome);
                // An accepted text changed the target, and the next one would be refused for that.
                target = api.newTarget(place);
            }
        }
        assertThat(wrong).as("not answered with %s", expected).isEmpty();
        assertThat(api.totals()).as("quotes, reviews, versions, movements and keys").isEqualTo(before);
    }

    private static Stream<String> each(int[][] ranges) {
        return Stream.of(ranges).flatMapToInt(range -> IntStream.rangeClosed(range[0], range[1])).mapToObj(Character::toString);
    }

    /** Not a {@code @Configuration}: the application scans com.northgate and must not find it in other tests. */
    static class FixedClock {

        @Bean
        @Primary
        Clock fixedClock() {
            return Clock.fixed(Instant.parse("2026-12-23T09:15:30Z"), ZoneOffset.UTC);
        }
    }
}
