package com.northgate.architecture;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowable;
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
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import javax.tools.JavaCompiler;
import javax.tools.ToolProvider;
import org.flywaydb.core.Flyway;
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
    private static final Pattern SOURCE = Pattern.compile("(?:.*/)?src/main/java/(.+)\\.java");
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

    @Test
    void S21_AC3_rules_see_every_class_of_every_project() throws IOException {
        List<String> notSeen = new ArrayList<>();
        for (String type : sourceTypes()) {
            if (!PRODUCT.contain(type)) {
                notSeen.add(type);
            }
        }
        assertThat(notSeen).as("classes that no rule checks").isEmpty();
    }

    /** The rules know a layer by its folders. A class that they put in no layer, or in another one, would be checked by fewer rules. */
    @Test
    void S37_AC3_the_rules_put_every_class_in_the_layer_of_its_project() throws IOException {
        Map<String, Set<String>> layers = Map.of(
                "domain", Set.of("domain", "contract"), "application", Set.of("application"), "persistence", Set.of("persistence"),
                "presentation", Set.of("web"), "bootstrap", Set.of("configuration"));
        List<String> wrong = new ArrayList<>();
        Set<String> seen = new TreeSet<>();
        for (String file : ProjectLayoutTest.files(ProjectLayoutTest.BACKEND, ".java")) {
            Matcher source = SOURCE.matcher(file);
            if (!source.matches() || source.group(1).matches("com/northgate/(app|shared)/.*")) {
                continue;
            }
            String layer = ArchitectureRules.layerOf(PRODUCT.get(source.group(1).replace('/', '.')));
            seen.add(layer);
            if (!layers.getOrDefault(file.substring(0, file.indexOf('/')), Set.of()).contains(layer)) {
                wrong.add(file + " is in the layer \"" + layer + "\"");
            }
        }

        assertThat(wrong).isEmpty();
        assertThat(seen).containsExactly("application", "configuration", "contract", "domain", "persistence", "web");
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

    @Test
    void ARC_14_finds_each_kind_of_class_in_its_patch(@TempDir Path folder) throws IOException {
        JavaClasses classes = new ClassFileImporter().importPath(compilePatch(PATCHES.resolve("ARC-14.patch"), folder));

        assertThat(String.join("\n", violations("ARC-14", classes)))
                .contains("EvalAggregate.items", "EvalResult.items", "EvalAdapter.findNames");
    }

    /** One movement and the migrations of the product. Without a trigger, one of the statements changes it. */
    @Test
    void NFR1_AC2_ARC_9_a_movement_cannot_be_changed_or_deleted() throws SQLException {
        try (PostgreSQLContainer database = Postgres.create()) {
            database.start();
            Flyway.configure().dataSource(database.getJdbcUrl(), database.getUsername(), database.getPassword())
                    .load().migrate();
            try (Connection connection = DriverManager.getConnection(
                    database.getJdbcUrl(), database.getUsername(), database.getPassword());
                    Statement sql = connection.createStatement()) {
                addMovementWithoutPolicy(sql);
                String before = movements(sql);
                for (String change : List.of("update premium_movement set amount = 0", "delete from premium_movement",
                        "truncate premium_movement", "truncate policy cascade")) {
                    Throwable rejected = catchThrowable(() -> sql.execute(change));
                    if (rejected == null || !rejected.getMessage().contains("premium_movement")) {
                        fail("ARC-9 violated: \"" + change + "\" gives " + rejected);
                    }
                    assertThat(movements(sql)).as(change).isEqualTo(before);
                }
            }
        }
    }

    /** The role skips foreign keys, so this needs no policy and does not depend on the columns of its table. */
    private static void addMovementWithoutPolicy(Statement sql) {
        try {
            sql.execute("set session_replication_role = replica");
            sql.execute("""
                    insert into premium_movement (id, policy_id, number, type, effective_date, amount, reason,
                        recorded_by_id, recorded_by_name, recorded_at)
                    values (gen_random_uuid(), gen_random_uuid(), 1, 'ISSUE', '2026-12-23', 630.00, 'Issued',
                        'agent-a', 'Agent A', now())
                    """);
            sql.execute("set session_replication_role = origin");
        } catch (SQLException e) {
            fail("ARC-9 violated: a movement cannot be stored: " + e.getMessage(), e);
        }
    }

    private static String movements(Statement sql) throws SQLException {
        try (ResultSet rows = sql.executeQuery("select jsonb_agg(to_jsonb(m))::text from premium_movement m")) {
            rows.next();
            return rows.getString(1);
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

    private static List<String> sourceTypes() throws IOException {
        List<String> types = new ArrayList<>();
        for (String file : ProjectLayoutTest.files(ProjectLayoutTest.BACKEND, ".java")) {
            Matcher source = SOURCE.matcher(file);
            if (source.matches()) {
                types.add(source.group(1).replace('/', '.'));
            }
        }
        assertThat(types).contains(NorthgateApplication.class.getName());
        return types;
    }

    static Path compilePatch(Path patch, Path folder) throws IOException {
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
