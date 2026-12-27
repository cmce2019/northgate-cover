package com.northgate.architecture;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;
import static org.junit.jupiter.api.Assertions.fail;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.time.format.ResolverStyle;
import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** Where the migrations are and how they are called. It reads the source files, never the compiled copies. */
@Tag("architecture")
class MigrationFilesTest {

    private static final Path BACKEND = Path.of("");
    private static final Path FOLDER = Path.of("src/main/resources/db/migration");

    /** From before S20. Flyway stops if their names change, so they stay. Never add one: a new file has its module. */
    private static final List<String> OLD_NAMES = List.of(
            "V202612232100__create_quote.sql",
            "V202612240900__add_policy_to_quote.sql",
            "V202612240901__create_policy.sql",
            "V202612240902__add_reversed_to_policy_version.sql",
            "V202612241100__add_review_to_quote.sql",
            "V202612241606__add_policy_search_index.sql",
            "V202612250900__grant_application_permissions.sql");

    /** Not a migration: Flyway runs it before them. */
    private static final String CALLBACK = "beforeMigrate.sql";

    private static final Pattern NAME = Pattern.compile("V(\\d{12})__(quoting|policy|app)_[a-z0-9_]+\\.sql");
    private static final DateTimeFormatter VERSION =
            DateTimeFormatter.ofPattern("uuuuMMddHHmm").withResolverStyle(ResolverStyle.STRICT);

    @Test
    void S20_AC1_S20_AC3_every_migration_is_directly_in_the_folder_with_its_module_in_the_name() throws IOException {
        check(migrations(BACKEND));
    }

    @Test
    void S20_AC1_the_order_of_the_names_is_the_order_of_the_versions() throws IOException {
        List<String> names;
        try (Stream<Path> files = Files.list(migrations(BACKEND))) {
            names = files.map(file -> file.getFileName().toString()).filter(name -> name.startsWith("V")).sorted().toList();
        }

        assertThat(names).as("directly in db/migration").containsAll(OLD_NAMES);
        List<Long> versions = names.stream().map(name -> Long.valueOf(name.substring(1, name.indexOf("__")))).toList();
        assertThat(versions).isSorted().doesNotHaveDuplicates();
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "policy/V202612240901__create_policy.sql",
        "policy/V202612271000__policy_add_channel.sql",
        "V202612271000__add_channel.sql",
        "V202612271000__billing_add_channel.sql",
        "V202613271000__policy_add_channel.sql",
        "V202702290900__policy_add_channel.sql",
        "V2026122710__policy_add_channel.sql",
        "V202612271000_policy_add_channel.sql",
        "R__policy_add_channel.sql",
    })
    void S20_AC3_the_check_fails_and_names_the_file(String wrong, @TempDir Path folder) throws IOException {
        add(folder, "V202612271001__app_correct.sql");
        add(folder, wrong);

        Throwable failure = catchThrowable(() -> check(folder));

        assertThat(failure).isInstanceOf(AssertionError.class).hasMessageContaining(wrong);
        assertThat(failure.getMessage()).doesNotContain("V202612271001__app_correct.sql");
    }

    @Test
    void S20_AC3_the_check_accepts_old_and_correct_names(@TempDir Path folder) throws IOException {
        for (String name : OLD_NAMES) {
            add(folder, name);
        }
        add(folder, CALLBACK);
        add(folder, "V202612271000__policy_add_channel.sql");
        add(folder, "V202612271001__quoting_add_channel.sql");
        add(folder, "V202612271002__app_add_channel.sql");
        // Git does not store an empty folder, and a file of the system or of Git is not a migration.
        add(folder, ".gitkeep");
        Files.createDirectory(folder.resolve("policy"));

        check(folder);
    }

    @Test
    void S20_AC1_the_check_fails_without_exactly_one_folder(@TempDir Path backend) throws IOException {
        assertThat(catchThrowable(() -> migrations(backend))).isInstanceOf(AssertionError.class);

        Path first = Files.createDirectories(backend.resolve("one").resolve(FOLDER));
        assertThat(migrations(backend)).isEqualTo(first);

        Files.createDirectories(backend.resolve("two").resolve(FOLDER));
        assertThat(catchThrowable(() -> migrations(backend))).isInstanceOf(AssertionError.class)
                .hasMessageContaining("one").hasMessageContaining("two");
    }

    /** Wherever it is below the backend, so that a new Maven project can have it. */
    private static Path migrations(Path backend) throws IOException {
        List<Path> found;
        try (Stream<Path> paths = Files.find(backend, 20,
                (path, attributes) -> attributes.isDirectory() && path.endsWith(FOLDER))) {
            found = paths.sorted().toList();
        }
        assertThat(found).as("folders that end in " + FOLDER).hasSize(1);
        return found.getFirst();
    }

    private static void check(Path folder) throws IOException {
        List<String> wrong;
        try (Stream<Path> paths = Files.walk(folder)) {
            wrong = paths.filter(Files::isRegularFile).filter(file -> !file.getFileName().toString().startsWith("."))
                    .map(file -> folder.relativize(file).toString().replace('\\', '/'))
                    .filter(file -> !isCorrect(file)).sorted().toList();
        }
        if (!wrong.isEmpty()) {
            fail("Every migration must be directly in db/migration, as V<yyyyMMddHHmm>__<module>_<description>.sql with"
                    + " the module quoting, policy or app. Wrong:\n" + String.join("\n", wrong));
        }
    }

    private static boolean isCorrect(String file) {
        if (file.equals(CALLBACK) || OLD_NAMES.contains(file)) {
            return true;
        }
        Matcher name = NAME.matcher(file);
        return name.matches() && exists(name.group(1));
    }

    private static boolean exists(String version) {
        try {
            LocalDateTime.parse(version, VERSION);
            return true;
        } catch (DateTimeParseException e) {
            return false;
        }
    }

    private static void add(Path folder, String file) throws IOException {
        Path path = folder.resolve(file);
        Files.createDirectories(path.getParent());
        Files.writeString(path, "select 1;\n");
    }
}
