package com.northgate.acceptance;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/** Only the start of a database is tried again. Reads the sources: Maven runs the tests in prueba/src/backend. */
class RetryRulesAcceptanceTest {

    private static final Path BACKEND = Path.of("").toAbsolutePath();
    private static final Path ROOT = BACKEND.resolve("../../..").normalize();
    private static final Path TESTS = ROOT.resolve("prueba/tests");
    private static final List<String> JAVA_FOLDERS = List.of("unit", "integration", "architecture");
    private static final Path FACTORY = Path.of("integration/com/northgate/support/PostgresContainers.java");

    // In two parts, or this file would break its own rule.
    private static final String IMAGE_PROPERTY = "postgres" + ".image";
    private static final Pattern OWN_DATABASE =
            Pattern.compile("new\\s+[\\w.]*PostgreSQLContainer\\b|" + Pattern.quote(IMAGE_PROPERTY));

    private static final Pattern RERUN = Pattern.compile("rerunFailingTestsCount|--retries");
    private static final Pattern RETRIES = Pattern.compile("\\bretries\\b[\"']?\\s*:\\s*+(?!0\\s*(?:[,}]|$))",
            Pattern.MULTILINE);

    @Test
    void E15_AC5_only_the_factory_creates_a_postgresql_container() throws IOException {
        assertThat(TESTS.resolve(FACTORY)).isRegularFile();
        for (String folder : JAVA_FOLDERS) {
            assertThat(files(TESTS.resolve(folder))).as(folder).isNotEmpty();
        }
        assertThat(filesWithOwnDatabase(TESTS, javaTests(TESTS))).as("must use PostgresContainers, or Postgres in acceptance").isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "var database = new PostgreSQL" + "Container(image);",
        "var database = new org.testcontainers.postgresql.PostgreSQL" + "Container(image);",
        "String image = System.getProperty(\"postgres" + ".image\");"
    })
    void E15_AC5_another_file_with_its_own_database_is_named(String line, @TempDir Path folder) throws IOException {
        write(folder.resolve(FACTORY), line);
        List<String> wrong = List.of("architecture/com/northgate/architecture/RulesTest.java",
                "integration/com/northgate/acceptance/policy/PolicyAcceptanceTest.java", "unit/com/northgate/policy/model/PolicyTest.java");
        for (String file : wrong) {
            write(folder.resolve(file), line);
        }
        write(folder.resolve("unit/com/northgate/policy/model/GoodTest.java"), "var database = PostgresContainers.create();");

        assertThat(filesWithOwnDatabase(folder, javaTests(folder))).containsExactlyInAnyOrderElementsOf(wrong);
    }

    @Test
    void E15_AC6_no_test_is_retried() throws IOException {
        List<Path> files = new ArrayList<>(
                List.of(BACKEND.resolve("pom.xml"), TESTS.resolve("pom.xml"), ROOT.resolve("verify.sh")));
        for (Path project : projects(BACKEND)) {
            files.add(project.resolve("pom.xml"));
        }
        files.addAll(files(BACKEND.resolve(".mvn")));

        for (Path file : files) {
            assertThat(RERUN.matcher(read(file)).find()).as("%s runs failed tests again", file).isFalse();
        }
        Path playwright = ROOT.resolve("prueba/tests/e2e/playwright.config.ts");
        assertThat(RETRIES.matcher(read(playwright)).find()).as("%s has retries", playwright).isFalse();
    }

    @ParameterizedTest
    @ValueSource(strings = {"retries: 2,", "retries: process.env.CI ? 2 : 0,", "'retries': 1}", "retries:10"})
    void E15_AC6_retries_other_than_zero_are_found(String line) {
        assertThat(RETRIES.matcher("  forbidOnly: true,\n  " + line + "\n").find()).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"retries: 0,", "retries: 0", "{retries: 0}", "timeout: 30_000,"})
    void E15_AC6_zero_or_no_retries_are_accepted(String line) {
        assertThat(RETRIES.matcher("  forbidOnly: true,\n  " + line + "\n").find()).isFalse();
    }

    /** The folders of the backend that have a pom.xml. */
    private static List<Path> projects(Path backend) throws IOException {
        try (Stream<Path> folders = Files.list(backend)) {
            return folders.filter(folder -> Files.isRegularFile(folder.resolve("pom.xml"))).sorted().toList();
        }
    }

    private static List<Path> javaTests(Path tests) throws IOException {
        List<Path> found = new ArrayList<>();
        for (String folder : JAVA_FOLDERS) {
            found.addAll(files(tests.resolve(folder)));
        }
        return found;
    }

    /** Relative to the folder, except the factory. */
    private static List<String> filesWithOwnDatabase(Path folder, List<Path> files) throws IOException {
        List<String> found = new ArrayList<>();
        for (Path file : files) {
            Path relative = folder.relativize(file);
            if (file.toString().endsWith(".java") && !relative.equals(FACTORY)
                    && OWN_DATABASE.matcher(read(file)).find()) {
                found.add(relative.toString());
            }
        }
        return found;
    }

    private static List<Path> files(Path folder) throws IOException {
        try (Stream<Path> paths = Files.walk(folder)) {
            return paths.filter(Files::isRegularFile).sorted().toList();
        }
    }

    private static String read(Path file) throws IOException {
        return Files.readString(file);
    }

    private static void write(Path file, String content) throws IOException {
        Files.createDirectories(file.getParent());
        Files.writeString(file, content);
    }
}
