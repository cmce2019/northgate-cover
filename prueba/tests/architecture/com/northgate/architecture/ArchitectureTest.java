package com.northgate.architecture;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.fail;

import com.northgate.acceptance.Postgres;
import com.northgate.app.NorthgateApplication;
import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import com.tngtech.archunit.lang.ArchRule;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;
import javax.tools.JavaCompiler;
import javax.tools.ToolProvider;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.MethodSource;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.context.TestContextManager;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** Prints "ARC-n violated" for a broken rule. The evals look for that text. */
@Tag("architecture")
class ArchitectureTest {

    private static final Path PATCHES = Path.of("../../tests/evals");
    private static final JavaClasses PRODUCT = new ClassFileImporter()
            .withImportOption(new ImportOption.DoNotIncludeTests()).importPackages("com.northgate");

    static Stream<String> ids() {
        return ArchitectureRules.BY_ID.keySet().stream().sorted();
    }

    @ParameterizedTest(name = "E01_AC6 {0}")
    @MethodSource("ids")
    void E01_AC6_product_respects_the_rule(String id) {
        List<String> broken = violations(id, PRODUCT);
        if (!broken.isEmpty()) {
            fail(id + " violated: " + String.join("\n", broken));
        }
    }

    @Test
    void E01_AC6_rules_see_the_product() {
        assertThat(PRODUCT.contain(NorthgateApplication.class)).isTrue();
    }

    /** The harness adds each patch to the product. This is the fast version of that proof, on every run. */
    @ParameterizedTest(name = "E01_AC6 {0} detects its patch")
    @MethodSource("ids")
    void E01_AC6_rule_detects_its_violation(String id, @TempDir Path folder) throws IOException {
        JavaClasses classes = new ClassFileImporter().importPath(compilePatch(PATCHES.resolve(id + ".patch"), folder));

        assertThat(violations(id, classes)).as("what the rule finds in its own patch").isNotEmpty();
    }

    @Test
    void E01_AC6_schema_comes_from_migrations_and_matches_the_entities() throws Exception {
        try (PostgreSQLContainer database = Postgres.create()) {
            database.start();
            Application.database = database;
            var manager = new TestContextManager(Application.class);
            try {
                var environment = manager.getTestContext().getApplicationContext().getEnvironment();
                String mode = environment.getProperty("spring.jpa.hibernate.ddl-auto");
                if (!"validate".equals(mode)) {
                    fail("ARC-12 violated: spring.jpa.hibernate.ddl-auto is " + mode + ", not validate");
                }
            } catch (IllegalStateException e) {
                for (Throwable cause = e; cause != null; cause = cause.getCause()) {
                    if (cause.getClass().getSimpleName().equals("SchemaManagementException")) {
                        fail("ARC-12 violated: " + cause.getMessage(), e);
                    }
                }
                throw e;
            } finally {
                manager.getTestContext().markApplicationContextDirty(null);
            }
        }
    }

    /** Started by hand, so that a wrong schema is reported with its rule. */
    @SpringBootTest(classes = NorthgateApplication.class, webEnvironment = WebEnvironment.MOCK)
    static class Application {
        static PostgreSQLContainer database;

        @DynamicPropertySource
        static void database(DynamicPropertyRegistry registry) {
            registry.add("spring.datasource.url", () -> database.getJdbcUrl());
            registry.add("spring.datasource.username", () -> database.getUsername());
            registry.add("spring.datasource.password", () -> database.getPassword());
        }
    }

    private static List<String> violations(String id, JavaClasses classes) {
        List<String> found = new ArrayList<>();
        for (ArchRule rule : ArchitectureRules.BY_ID.get(id)) {
            found.addAll(rule.allowEmptyShould(true).evaluate(classes).getFailureReport().getDetails());
        }
        return found;
    }

    private static Path compilePatch(Path patch, Path folder) throws IOException {
        List<String> sources = new ArrayList<>();
        StringBuilder content = new StringBuilder();
        Path file = null;
        for (String line : Files.readAllLines(patch)) {
            if (line.startsWith("+++ b/")) {
                write(file, content);
                file = folder.resolve("src").resolve(line.substring(line.indexOf("com/northgate")));
                sources.add(file.toString());
                content.setLength(0);
            } else if (line.startsWith("+") && !line.startsWith("+++")) {
                content.append(line.substring(1)).append('\n');
            }
        }
        write(file, content);

        Path output = Files.createDirectories(folder.resolve("classes"));
        List<String> arguments = new ArrayList<>(
                List.of("-proc:none", "-d", output.toString(), "-classpath", System.getProperty("java.class.path")));
        arguments.addAll(sources);
        JavaCompiler compiler = ToolProvider.getSystemJavaCompiler();
        var errors = new ByteArrayOutputStream();
        int result = compiler.run(null, errors, errors, arguments.toArray(String[]::new));
        assertThat(result).as("compilation of %s: %s", patch, errors).isZero();
        return output;
    }

    private static void write(Path file, StringBuilder content) throws IOException {
        if (file != null) {
            Files.createDirectories(file.getParent());
            Files.writeString(file, content);
        }
    }
}
