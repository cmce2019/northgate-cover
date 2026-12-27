package architecture;

import static com.tngtech.archunit.base.DescribedPredicate.describe;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.fail;

import com.tngtech.archunit.core.domain.JavaClass;
import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import com.tngtech.archunit.lang.ArchRule;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import javax.xml.parsers.DocumentBuilderFactory;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

/** One Maven project for each layer (ADR-010), and the folders inside a layer. It reads the files, not the build. */
@Tag("architecture")
class ProjectLayoutTest {

    static final Path BACKEND = Path.of("").toAbsolutePath();

    /** The projects that each one may name in its pom.xml. */
    private static final Map<String, Set<String>> MAY_USE = Map.of(
            "domain", Set.of(),
            "application", Set.of("domain"),
            "infrastructure", Set.of("application", "domain"),
            "persistence", Set.of("application", "domain", "infrastructure"),
            "migrations", Set.of(),
            "presentation", Set.of("application", "domain", "infrastructure"),
            "bootstrap", Set.of("domain", "application", "infrastructure", "persistence", "migrations", "presentation"));

    /** The layers of each project, as packages below com.northgate. The folders inside a layer are in FOLDERS. */
    private static final Map<String, Pattern> LAYERS = Map.of(
            "domain", Pattern.compile("shared|\\w+\\.(domain|api)(\\..+)?"),
            "application", Pattern.compile("\\w+\\.application(\\..+)?"),
            "infrastructure", Pattern.compile("app"),
            "persistence", Pattern.compile("\\w+\\.infrastructure\\.persistence(\\..+)?"),
            "migrations", Pattern.compile("app"),
            "presentation", Pattern.compile("app\\.web(\\..+)?|\\w+\\.infrastructure\\.web(\\..+)?"),
            "bootstrap", Pattern.compile("app|\\w+\\.infrastructure\\.configuration|rating\\.infrastructure"));

    /** Every package that may have a class. The ones without a folder have few files. */
    private static final Pattern FOLDERS = Pattern.compile(String.join("|",
            "shared", "support", "app",
            "\\w+\\.api",
            "\\w+\\.domain\\.(model|error|repository)", "quoting\\.domain\\.review", "rating\\.domain\\.service",
            "\\w+\\.application\\.(service|command|result|port)",
            "\\w+\\.infrastructure\\.persistence\\.(entity|repository)",
            "\\w+\\.infrastructure\\.web\\.(controller|request|response|validation)",
            "app\\.web\\.(controller|request|response|validation|error|filter)",
            "\\w+\\.infrastructure\\.configuration", "rating\\.infrastructure"));

    static Stream<String> projects() {
        return MAY_USE.keySet().stream().sorted();
    }

    @Test
    void S21_AC1_the_backend_has_exactly_the_seven_projects() throws Exception {
        assertThat(texts(read(BACKEND.resolve("pom.xml")).getElementsByTagName("module")))
                .containsExactlyInAnyOrderElementsOf(MAY_USE.keySet());
        assertThat(files(BACKEND, "pom.xml")).containsExactlyInAnyOrderElementsOf(
                Stream.concat(Stream.of("pom.xml"), projects().map(project -> project + "/pom.xml")).toList());
    }

    @Test
    void S21_AC1_every_java_file_is_in_the_project_of_its_layer() throws IOException {
        List<String> wrong = filesOutsideTheirProject(BACKEND);
        if (!wrong.isEmpty()) {
            fail("In no project, or in one that is not the project of its layer:\n" + String.join("\n", wrong));
        }
    }

    @Test
    void S21_AC1_the_start_and_the_migrations_are_in_their_projects() throws IOException {
        assertThat(files(BACKEND, "NorthgateApplication.java"))
                .containsExactly("bootstrap/src/main/java/com/northgate/app/NorthgateApplication.java");
        assertThat(files(BACKEND, "Migrations.java"))
                .containsExactly("migrations/src/main/java/com/northgate/app/Migrations.java");
        assertThat(files(BACKEND, ".sql").stream().filter(file -> file.contains("src/main/"))).isNotEmpty()
                .allMatch(file -> file.startsWith("migrations/src/main/resources/db/migration/"));
    }

    @ParameterizedTest
    @CsvSource({
        "src/main/java/com/northgate/shared/Wrong.java",
        "billing/src/main/java/com/northgate/billing/domain/model/Wrong.java",
        "domain/other/com/northgate/shared/Wrong.java",
        "domain/src/main/java/com/northgate/policy/application/service/Wrong.java",
        "application/src/main/java/com/northgate/policy/infrastructure/persistence/entity/Wrong.java",
        "infrastructure/src/main/java/com/northgate/app/web/filter/Wrong.java",
        "presentation/src/main/java/com/northgate/policy/infrastructure/persistence/entity/Wrong.java",
        "bootstrap/src/main/java/com/northgate/policy/domain/model/Wrong.java",
    })
    void S21_AC1_a_file_in_another_place_is_named(String wrong, @TempDir Path backend) throws IOException {
        add(backend, "domain/src/main/java/com/northgate/shared/Correct.java");
        add(backend, "bootstrap/src/test/java/com/northgate/policy/application/service/CorrectTest.java");
        add(backend, wrong);

        assertThat(filesOutsideTheirProject(backend)).containsExactly(wrong);
    }

    @ParameterizedTest
    @MethodSource("projects")
    void S21_AC1_a_project_uses_only_the_projects_that_it_may(String project) throws Exception {
        assertThat(BACKEND.resolve(project).resolve("pom.xml")).isRegularFile();
        List<String> used = dependencies(read(BACKEND.resolve(project).resolve("pom.xml"))).stream()
                .map(dependency -> text(dependency, "artifactId")).filter(MAY_USE::containsKey).toList();

        assertThat(MAY_USE.get(project)).as("projects that %s may use", project).containsAll(used);
    }

    /** Also what the main pom.xml gives to every project. */
    @ParameterizedTest
    @ValueSource(strings = {"pom.xml", "domain/pom.xml"})
    void S21_AC1_domain_has_only_dependencies_for_tests(String pom) throws Exception {
        assertThat(BACKEND.resolve(pom)).isRegularFile();
        List<String> notForTests = dependencies(read(BACKEND.resolve(pom))).stream()
                .filter(dependency -> !text(dependency, "scope").equals("test"))
                .map(dependency -> text(dependency, "artifactId")).toList();

        assertThat(notForTests).isEmpty();
    }

    @Test
    void S21_AC6_every_class_is_in_a_folder_of_its_layer() throws IOException {
        List<String> wrong = filesOutsideAFolder(BACKEND);
        if (!wrong.isEmpty()) {
            fail("Not in one of the folders of S21_AC6. " + wrong.size() + " files:\n" + String.join("\n", wrong));
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {
        // Directly in the layer
        "policy/domain", "policy/application", "policy/infrastructure", "policy/infrastructure/persistence",
        "policy/infrastructure/web", "app/web",
        // A folder that does not exist
        "policy/domain/helpers", "policy/application/search", "policy/infrastructure/persistence/search",
        "quoting/infrastructure/web/utils", "app/web/utils", "app/helpers", "policy/domain/model/part",
        // A folder of another layer, or of another module
        "policy/domain/port", "policy/application/model", "policy/domain/review", "quoting/domain/service",
        "policy/infrastructure/web/error",
    })
    void S21_AC6_a_class_in_another_folder_is_named(String folder, @TempDir Path backend) throws IOException {
        String wrong = "domain/src/main/java/com/northgate/" + folder + "/Wrong.java";
        add(backend, "domain/src/main/java/com/northgate/policy/domain/model/Correct.java");
        add(backend, wrong);

        assertThat(filesOutsideAFolder(backend)).containsExactly(wrong);
    }

    @ParameterizedTest
    @ValueSource(strings = {
        "shared", "app", "quoting/api", "policy/domain/model", "quoting/domain/review", "policy/domain/error",
        "policy/domain/repository", "rating/domain/service", "policy/application/service", "policy/application/command",
        "policy/application/result", "policy/application/port", "policy/infrastructure/persistence/entity",
        "policy/infrastructure/persistence/repository", "policy/infrastructure/web/controller",
        "policy/infrastructure/web/request", "policy/infrastructure/web/response", "policy/infrastructure/web/validation",
        "app/web/error", "app/web/filter", "app/web/validation", "quoting/infrastructure/configuration",
        "rating/infrastructure",
    })
    void S21_AC6_the_folders_of_the_table_are_accepted(String folder, @TempDir Path backend) throws IOException {
        add(backend, "bootstrap/src/main/java/com/northgate/" + folder + "/Correct.java");

        assertThat(filesOutsideAFolder(backend)).isEmpty();
    }

    @Test
    void S21_nothing_outside_persistence_uses_its_classes() {
        JavaClasses product = new ClassFileImporter()
                .withImportOption(new ImportOption.DoNotIncludeTests()).importPackages("com.northgate");

        assertThat(usesOfPersistence(product)).isEmpty();
    }

    /** Persistence may use itself. The class of another folder may not use it. */
    @Test
    void S21_a_use_of_persistence_from_outside_is_named(@TempDir Path folder) throws IOException {
        Path patch = folder.resolve("use.patch");
        Files.writeString(patch, """
                +++ b/com/northgate/evalviolation/infrastructure/persistence/entity/EvalRow.java
                +package com.northgate.evalviolation.infrastructure.persistence.entity;
                +
                +public class EvalRow {}
                +++ b/com/northgate/evalviolation/infrastructure/persistence/repository/EvalAdapter.java
                +package com.northgate.evalviolation.infrastructure.persistence.repository;
                +
                +import com.northgate.evalviolation.infrastructure.persistence.entity.EvalRow;
                +
                +public record EvalAdapter(EvalRow row) {}
                +++ b/com/northgate/evalviolation/infrastructure/configuration/EvalConfiguration.java
                +package com.northgate.evalviolation.infrastructure.configuration;
                +
                +import com.northgate.evalviolation.infrastructure.persistence.entity.EvalRow;
                +
                +public record EvalConfiguration(EvalRow row) {}
                """);
        JavaClasses classes = new ClassFileImporter().importPath(ArchitectureTest.compilePatch(patch, folder));

        assertThat(usesOfPersistence(classes)).isNotEmpty()
                .allMatch(use -> use.contains("EvalConfiguration") && use.contains("EvalRow"));
    }

    private static List<String> usesOfPersistence(JavaClasses classes) {
        ArchRule rule = noClasses().that(describe("are outside persistence", c -> !inPersistence(c)))
                .should().dependOnClassesThat(describe("are in persistence", ProjectLayoutTest::inPersistence));
        return rule.allowEmptyShould(true).evaluate(classes).getFailureReport().getDetails();
    }

    private static boolean inPersistence(JavaClass c) {
        return c.getPackageName().matches("com\\.northgate\\.\\w+\\.infrastructure\\.persistence(\\..+)?");
    }

    /** A test in bootstrap keeps the package of its class, so only the sources of the product must be in their layer. */
    private static List<String> filesOutsideTheirProject(Path backend) throws IOException {
        Pattern source = Pattern.compile("(\\w+)/src/(main|test)/java/com/northgate/(.+)/\\w[\\w-]*\\.java");
        List<String> wrong = new ArrayList<>();
        for (String file : files(backend, ".java")) {
            var parts = source.matcher(file);
            boolean correct = parts.matches() && LAYERS.containsKey(parts.group(1))
                    && (parts.group(2).equals("test")
                            || LAYERS.get(parts.group(1)).matcher(parts.group(3).replace('/', '.')).matches());
            if (!correct) {
                wrong.add(file);
            }
        }
        return wrong;
    }

    private static List<String> filesOutsideAFolder(Path backend) throws IOException {
        Pattern source = Pattern.compile(".*src/(?:main|test)/java/com/northgate/(.+)/\\w[\\w-]*\\.java");
        List<String> wrong = new ArrayList<>();
        for (String file : files(backend, ".java")) {
            var parts = source.matcher(file);
            if (!parts.matches() || !FOLDERS.matcher(parts.group(1).replace('/', '.')).matches()) {
                wrong.add(file);
            }
        }
        return wrong;
    }

    /** Relative names of the files that end in the text, without what Maven wrote in a target folder. */
    static List<String> files(Path backend, String end) throws IOException {
        try (Stream<Path> paths = Files.walk(backend)) {
            return paths.filter(Files::isRegularFile).map(file -> backend.relativize(file).toString().replace('\\', '/'))
                    .filter(file -> file.endsWith(end) && !("/" + file).contains("/target/")).sorted().toList();
        }
    }

    private static Element read(Path pom) throws Exception {
        return DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(pom.toFile()).getDocumentElement();
    }

    /** What the project uses, also in a profile. Not the versions in dependencyManagement, nor what a plugin needs. */
    private static List<Element> dependencies(Element project) {
        NodeList all = project.getElementsByTagName("dependency");
        List<Element> found = new ArrayList<>();
        for (int i = 0; i < all.getLength(); i++) {
            Element dependency = (Element) all.item(i);
            String owner = dependency.getParentNode().getParentNode().getNodeName();
            if (owner.equals("project") || owner.equals("profile")) {
                found.add(dependency);
            }
        }
        return found;
    }

    private static String text(Element parent, String name) {
        List<String> found = texts(parent.getElementsByTagName(name));
        return found.isEmpty() ? "" : found.getFirst();
    }

    private static List<String> texts(NodeList nodes) {
        List<String> found = new ArrayList<>();
        for (int i = 0; i < nodes.getLength(); i++) {
            found.add(nodes.item(i).getTextContent().strip());
        }
        return found;
    }

    private static void add(Path backend, String file) throws IOException {
        Path path = backend.resolve(file);
        Files.createDirectories(path.getParent());
        Files.writeString(path, "");
    }
}
