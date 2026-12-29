package com.northgate.architecture;

import static com.tngtech.archunit.base.DescribedPredicate.describe;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;
import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.fail;

import com.tngtech.archunit.core.domain.Dependency;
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
import java.util.TreeMap;
import java.util.TreeSet;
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
import org.w3c.dom.Node;
import org.w3c.dom.NodeList;

/** One Maven project for each layer and one for the tests (ADR-010), and their folders. It reads the files, not the build. */
@Tag("architecture")
class ProjectLayoutTest {

    static final Path BACKEND = Path.of("").toAbsolutePath();
    private static final Path TESTS = BACKEND.resolve("../../tests").normalize();
    private static final String TESTS_MODULE = "../../tests";

    /** The projects that each one may name in its pom.xml. */
    private static final Map<String, Set<String>> MAY_USE = Map.of(
            "domain", Set.of(),
            "application", Set.of("domain"),
            "infrastructure", Set.of("application", "domain"),
            "persistence", Set.of("application", "domain", "infrastructure"),
            "migrations", Set.of(),
            "presentation", Set.of("application", "domain", "infrastructure"),
            "bootstrap", Set.of("domain", "application", "infrastructure", "persistence", "migrations", "presentation"));

    /** Every folder below com/northgate that may have a class, for each project (S37). */
    private static final Map<String, Pattern> FOLDERS = Map.of(
            "domain", Pattern.compile("shared|policy/(model|error|repository)|quoting/(model|error|repository|review|contract)"
                    + "|rating/(model|error|service|contract)"),
            "application", Pattern.compile("(policy|quoting)/(service|command|result|port)"),
            "infrastructure", Pattern.compile("app"),
            "persistence", Pattern.compile("(policy|quoting)/(entity|jpa)"),
            "migrations", Pattern.compile("app"),
            "presentation", Pattern.compile("(policy|quoting)/(controller|request|response|validation)|app/(error|filter|validation|version)"
                    + "|shared/validation"),
            "bootstrap", Pattern.compile("app|(quoting|rating)/configuration"));

    /** The project says the layer, so no package repeats it. {@code api} was read as the REST API. */
    private static final Set<String> NOT_IN_A_PACKAGE =
            Set.of("domain", "application", "infrastructure", "persistence", "web", "api");

    private static final Pattern SOURCE = Pattern.compile("(\\w+)/src/main/java/com/northgate/(.+)/\\w[\\w-]*\\.java");

    static Stream<String> projects() {
        return MAY_USE.keySet().stream().sorted();
    }

    @Test
    void S21_AC1_the_backend_has_exactly_the_seven_projects() throws Exception {
        assertThat(modules(read(BACKEND.resolve("pom.xml")), "project")).containsExactlyInAnyOrderElementsOf(MAY_USE.keySet());
        assertThat(files(BACKEND, "pom.xml")).containsExactlyInAnyOrderElementsOf(
                Stream.concat(Stream.of("pom.xml"), projects().map(project -> project + "/pom.xml")).toList());
    }

    /** The image has only this folder. A module that does not exist there would stop its build. */
    @Test
    void S37_AC8_the_project_of_the_tests_is_built_only_where_its_folder_exists() throws Exception {
        Element pom = read(BACKEND.resolve("pom.xml"));

        assertThat(modules(pom, "profile")).containsExactly(TESTS_MODULE);
        Element profile = (Element) moduleNodes(pom, "profile").getFirst().getParentNode().getParentNode();
        assertThat(texts(profile.getElementsByTagName("exists"))).singleElement().asString().endsWith(TESTS_MODULE + "/pom.xml");
        assertThat(TESTS.resolve("pom.xml")).isRegularFile();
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
        "billing/src/main/java/com/northgate/billing/model/Wrong.java",
        "domain/other/com/northgate/shared/Wrong.java",
        "domain/src/main/java/com/northgate/policy/service/Wrong.java",
        "application/src/main/java/com/northgate/policy/entity/Wrong.java",
        "infrastructure/src/main/java/com/northgate/app/filter/Wrong.java",
        "presentation/src/main/java/com/northgate/policy/entity/Wrong.java",
        "bootstrap/src/main/java/com/northgate/policy/model/Wrong.java",
        "domain/src/test/java/com/northgate/policy/model/WrongTest.java",
    })
    void S21_AC1_a_file_in_another_place_is_named(String wrong, @TempDir Path backend) throws IOException {
        add(backend, "domain/src/main/java/com/northgate/shared/Correct.java");
        add(backend, "application/src/main/java/com/northgate/policy/service/Correct.java");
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
    void S21_AC1_domain_has_no_dependency(String pom) throws Exception {
        assertThat(BACKEND.resolve(pom)).isRegularFile();
        List<String> used = dependencies(read(BACKEND.resolve(pom))).stream()
                .map(dependency -> text(dependency, "artifactId")).toList();

        assertThat(used).isEmpty();
    }

    @Test
    void S37_AC1_every_class_is_in_a_folder_of_the_table() throws IOException {
        List<String> wrong = filesOutsideAFolder(BACKEND);
        if (!wrong.isEmpty()) {
            fail("Not in one of the folders of S37. " + wrong.size() + " files:\n" + String.join("\n", wrong));
        }
    }

    @ParameterizedTest
    @CsvSource({
        // Directly in the module, or in the project
        "domain, policy", "application, policy", "persistence, policy", "presentation, policy", "presentation, app",
        // A folder that does not exist
        "domain, policy/helpers", "application, policy/search", "persistence, policy/search", "presentation, quoting/utils",
        "presentation, app/utils", "infrastructure, app/helpers", "domain, policy/model/part",
        // A folder of another layer, or of another module
        "domain, policy/port", "application, policy/model", "domain, policy/review", "domain, quoting/service",
        "domain, policy/contract", "application, rating/service", "domain, rating/repository", "presentation, policy/error",
        "persistence, policy/repository", "bootstrap, policy/configuration",
        // Only the checks of payloads, and only in presentation (S55)
        "presentation, shared", "presentation, shared/error", "domain, shared/validation", "application, shared/validation",
        // The names of before, with the layer
        "domain, policy/domain/model", "domain, quoting/api", "application, policy/application/service",
        "persistence, policy/infrastructure/persistence/entity", "presentation, policy/infrastructure/web/controller",
        "presentation, app/web/error", "bootstrap, quoting/infrastructure/configuration", "bootstrap, rating/infrastructure",
    })
    void S37_AC1_a_class_in_another_folder_is_named(String project, String folder, @TempDir Path backend) throws IOException {
        String wrong = project + "/src/main/java/com/northgate/" + folder + "/Wrong.java";
        add(backend, "domain/src/main/java/com/northgate/policy/model/Correct.java");
        add(backend, wrong);

        assertThat(filesOutsideAFolder(backend)).containsExactly(wrong);
    }

    @ParameterizedTest
    @CsvSource({
        "domain, shared", "domain, policy/model", "domain, policy/error", "domain, policy/repository", "domain, quoting/model",
        "domain, quoting/error", "domain, quoting/repository", "domain, quoting/review", "domain, quoting/contract",
        "domain, rating/model", "domain, rating/error", "domain, rating/service", "domain, rating/contract",
        "application, policy/service", "application, policy/command", "application, policy/result", "application, policy/port",
        "application, quoting/service", "application, quoting/command", "application, quoting/result", "application, quoting/port",
        "persistence, policy/entity", "persistence, policy/jpa", "persistence, quoting/entity", "persistence, quoting/jpa",
        "presentation, policy/controller", "presentation, policy/request", "presentation, policy/response",
        "presentation, policy/validation", "presentation, quoting/controller", "presentation, quoting/request",
        "presentation, quoting/response", "presentation, quoting/validation", "presentation, app/error",
        "presentation, app/filter", "presentation, app/validation", "presentation, app/version", "presentation, shared/validation",
        "bootstrap, quoting/configuration",
        "bootstrap, rating/configuration", "bootstrap, app", "infrastructure, app", "migrations, app",
    })
    void S37_AC1_the_folders_of_the_table_are_accepted(String project, String folder, @TempDir Path backend) throws IOException {
        add(backend, project + "/src/main/java/com/northgate/" + folder + "/Correct.java");

        assertThat(filesOutsideAFolder(backend)).isEmpty();
        assertThat(filesOutsideTheirProject(backend)).isEmpty();
    }

    /** From the compiled classes: a file can say another package than its folder. */
    @Test
    void S37_AC1_no_package_repeats_the_layer_of_its_project() {
        List<String> wrong = classesWithALayerInTheirPackage(product());
        if (!wrong.isEmpty()) {
            fail("A part of their package is one of " + new TreeSet<>(NOT_IN_A_PACKAGE) + ". " + wrong.size() + " classes:\n"
                    + String.join("\n", wrong));
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"domain", "application", "infrastructure", "persistence", "web", "api"})
    void S37_AC1_a_class_with_a_layer_in_its_package_is_named(String part, @TempDir Path folder) throws IOException {
        JavaClasses classes = compiled(folder, Map.of(
                "com.northgate.evalviolation." + part + ".Wrong", "public class Wrong {}",
                "com.northgate.evalviolation.model." + part + ".AlsoWrong", "public class AlsoWrong {}",
                // The whole name of a part counts, and the name of the class does not.
                "com.northgate.evalviolation." + part + "s.Correct", "public class Correct { class " + part + " {} }"));

        assertThat(classesWithALayerInTheirPackage(classes)).containsExactlyInAnyOrder(
                "com.northgate.evalviolation." + part + ".Wrong", "com.northgate.evalviolation.model." + part + ".AlsoWrong");
    }

    @Test
    void S37_AC2_no_package_has_classes_of_two_projects() throws IOException {
        assertThat(packagesOfSeveralProjects(BACKEND)).as("Java joins them: a class could use what the other project hides").isEmpty();
    }

    @Test
    void S37_AC2_a_package_of_two_projects_is_named(@TempDir Path backend) throws IOException {
        add(backend, "domain/src/main/java/com/northgate/policy/repository/PolicyRepository.java");
        add(backend, "persistence/src/main/java/com/northgate/policy/repository/JpaPolicyRepository.java");
        add(backend, "domain/src/main/java/com/northgate/policy/model/Policy.java");
        add(backend, "persistence/src/main/java/com/northgate/quoting/entity/QuoteEntity.java");
        // Only this one is allowed, and not a folder inside it.
        add(backend, "infrastructure/src/main/java/com/northgate/app/Settings.java");
        add(backend, "bootstrap/src/main/java/com/northgate/app/Start.java");
        add(backend, "presentation/src/main/java/com/northgate/app/error/Problem.java");
        add(backend, "bootstrap/src/main/java/com/northgate/app/error/OtherProblem.java");

        assertThat(packagesOfSeveralProjects(backend)).containsExactly(
                "com.northgate.app.error in [bootstrap, presentation]", "com.northgate.policy.repository in [domain, persistence]");
    }

    /** A new folder of the domain must not be left out in silence. {@code shared} and {@code contract} are, as before S37. */
    @Test
    void S37_AC4_the_mutation_testing_sees_every_class_of_the_domain() throws Exception {
        assertThat(TESTS.resolve("pom.xml")).isRegularFile();
        List<Pattern> filter = filterOfTheDomain(read(TESTS.resolve("pom.xml")), "targetClasses");

        List<String> notMutated = types(BACKEND, "domain/src/main/java/").stream()
                .filter(type -> !type.matches("com\\.northgate\\.(shared|\\w+\\.contract)\\.\\w+"))
                .filter(type -> filter.stream().noneMatch(pattern -> pattern.matcher(type).matches())).toList();

        assertThat(notMutated).as("classes of domain without mutations").isEmpty();
    }

    /** PIT starts its tests again for each mutation. */
    @Test
    void S37_AC4_the_mutation_testing_runs_tests_of_unit_and_none_that_starts_a_container() throws Exception {
        assertThat(TESTS.resolve("pom.xml")).isRegularFile();
        List<Pattern> filter = filterOfTheDomain(read(TESTS.resolve("pom.xml")), "targetTests");

        assertThat(types(TESTS, "unit/")).filteredOn(type -> matches(filter, type)).isNotEmpty();
        assertThat(types(TESTS, "integration/")).filteredOn(type -> matches(filter, type)).isEmpty();
    }

    /** Without one of these the checks are weaker, or a test listens on another address (RISK-10), and nothing else fails. */
    @Test
    void S37_AC4_the_project_of_the_tests_keeps_the_limit_and_leaves_nothing_out() throws Exception {
        assertThat(TESTS.resolve("pom.xml")).isRegularFile();
        Element pom = read(TESTS.resolve("pom.xml"));

        assertThat(outsideExecutions(pom, "mutationThreshold").stream().map(ProjectLayoutTest::textOf)).containsExactly("85");
        assertThat(texts(pom.getElementsByTagName("mutationThreshold"))).as("every limit, also the ones of S43").containsOnly("85");
        assertThat(texts(pom.getElementsByTagName("failWhenNoMutations"))).containsExactly("true");
        assertThat(texts(pom.getElementsByTagName("server.address"))).containsExactly("127.0.0.1");
        assertThat(Stream.of("testFailureIgnore", "maven.test.failure.ignore", "skip", "skipPitest", "excludes", "groups",
                        "excludedGroups", "excludedClasses", "excludedMethods", "excludedTestClasses", "avoidCallsTo", "mutators",
                        "features"))
                .filteredOn(setting -> pom.getElementsByTagName(setting).getLength() > 0).isEmpty();
    }

    /** {@code ./verify.sh backend} uses the profile. One limit for everything together would hide a weak part behind the domain. */
    @Test
    void S43_AC4_money_use_cases_and_errors_have_mutation_testing_with_a_limit_each() throws Exception {
        assertThat(TESTS.resolve("pom.xml")).isRegularFile();
        Set<String> product = productTypes();
        // Without these, a filter that finds nothing would be right.
        assertThat(product).contains("com.northgate.shared.Money", "com.northgate.app.error.ProblemAdvice",
                "com.northgate.policy.service.ChangeTransactions", "com.northgate.quoting.service.ConvertQuote");
        assertThat(types(TESTS, "integration/")).contains("com.northgate.policy.service.IssuePolicyTransactionTest",
                "com.northgate.app.error.RejectedRequestsTest");

        assertThat(problemsOfTheParts(read(TESTS.resolve("pom.xml")), product, types(TESTS, "unit/"), types(TESTS, "integration/")))
                .isEmpty();
    }

    /** Each line changes one text of a correct example. An empty line is the correct example itself. */
    @ParameterizedTest
    @CsvSource(delimiter = '|', nullValues = "-", value = {
        "- | - | -",
        "<id>money</id> | <id>amounts</id> | amounts is not a part",
        "<id>money</id> | <id>amounts</id> | money is missing",
        "<id>problem-advice</id> | <id>money</id> | money is there 2 times",
        "<id>quality</id> | <id>slow</id> | money is not in the profile quality",
        "<phase>test</phase> | <phase>verify</phase> | money runs in the phase [verify]",
        "<goal>mutationCoverage</goal> | <goal>help</goal> | money runs the goals [help]",
        "<mutationThreshold>85</mutationThreshold> | <mutationThreshold>84</mutationThreshold> | money has the limit [84]",
        "<mutationThreshold>85</mutationThreshold> | <mutationThreshold>0</mutationThreshold> | money has the limit [0]",
        "<mutationThreshold>85</mutationThreshold> | '' | money has the limit []",
        "<targetClasses combine.self=\"override\"> | <targetClasses> | money adds its targetClasses to the ones of the domain",
        "<targetTests combine.self=\"override\"> | <targetTests> | money adds its targetTests to the ones of the domain",
        "<param>com.northgate.policy.service.*</param> | '' | use-cases leaves out com.northgate.policy.service.IssuePolicy",
        "<param>com.northgate.quoting.service.*</param> | <param>com.northgate.quoting.service.C*</param> "
                + "| use-cases leaves out com.northgate.quoting.service.ReviewQuote",
        "<param>com.northgate.policy.service.*</param> | <param>com.northgate.policy.*</param> "
                + "| use-cases also mutates com.northgate.policy.model.Policy",
        "<param>com.northgate.app.error.ProblemAdvice</param> | <param>com.northgate.app.error.*</param> "
                + "| problem-advice also mutates com.northgate.app.error.Problem",
        "<param>com.northgate.app.error.ProblemAdviceTest</param> | <param>com.northgate.app.error.*</param> "
                + "| problem-advice runs com.northgate.app.error.RejectedRequestsTest of integration",
        "<param>com.northgate.policy.service.IssuePolicyTest</param> | <param>com.northgate.policy.service.*</param> "
                + "| use-cases runs com.northgate.policy.service.IssuePolicyTransactionTest of integration",
        "<param>com.northgate.shared.MoneyTest</param> | <param>com.northgate.shared.CashTest</param> | money runs no test of unit",
    })
    void S43_AC4_a_part_that_is_missing_or_weaker_is_named(String right, String wrong, String problem, @TempDir Path folder)
            throws Exception {
        String correct = """
                <project>
                  <profiles><profile><id>quality</id><build><plugins>
                    <plugin><artifactId>other-plugin</artifactId>
                      <executions><execution><id>something</id></execution></executions></plugin>
                    <plugin><artifactId>pitest-maven</artifactId><executions>
                """ + part("money", "com.northgate.shared.Money", "com.northgate.shared.MoneyTest")
                + part("use-cases", "com.northgate.policy.service.*</param><param>com.northgate.quoting.service.*",
                        "com.northgate.policy.service.IssuePolicyTest</param><param>com.northgate.quoting.service.QuoteUseCasesTest")
                + part("problem-advice", "com.northgate.app.error.ProblemAdvice", "com.northgate.app.error.ProblemAdviceTest")
                + "</executions></plugin></plugins></build></profile></profiles></project>";
        if (right != null) {
            assertThat(correct).contains(right);
        }
        Path pom = Files.writeString(folder.resolve("pom.xml"),
                right == null ? correct : correct.replaceFirst(Pattern.quote(right), wrong));
        Set<String> product = Set.of("com.northgate.shared.Money", "com.northgate.shared.Explanation",
                "com.northgate.policy.service.IssuePolicy", "com.northgate.quoting.service.ConvertQuote",
                "com.northgate.quoting.service.ReviewQuote", "com.northgate.policy.model.Policy",
                "com.northgate.app.error.ProblemAdvice", "com.northgate.app.error.Problem");
        List<String> unit = List.of("com.northgate.shared.MoneyTest", "com.northgate.policy.service.IssuePolicyTest",
                "com.northgate.quoting.service.QuoteUseCasesTest", "com.northgate.app.error.ProblemAdviceTest");
        List<String> integration =
                List.of("com.northgate.policy.service.IssuePolicyTransactionTest", "com.northgate.app.error.RejectedRequestsTest");

        List<String> found = problemsOfTheParts(read(pom), product, unit, integration);

        if (problem == null) {
            assertThat(found).isEmpty();
        } else {
            assertThat(found).contains(problem);
        }
    }

    private static String part(String id, String classes, String tests) {
        return "<execution><id>" + id + "</id><phase>test</phase><goals><goal>mutationCoverage</goal></goals><configuration>"
                + "<targetClasses combine.self=\"override\"><param>" + classes + "</param></targetClasses>"
                + "<targetTests combine.self=\"override\"><param>" + tests + "</param></targetTests>"
                + "<mutationThreshold>85</mutationThreshold></configuration></execution>\n";
    }

    @Test
    void S37_AC5_the_terms_of_a_quote_have_another_name_than_the_payload() throws IOException {
        assertThat(files(BACKEND, "/QuoteTerms.java")).containsExactly("domain/src/main/java/com/northgate/quoting/model/QuoteTerms.java");
        assertThat(files(BACKEND, "/QuoteRequest.java")).isEmpty();
        assertThat(files(BACKEND, "/CreateQuoteRequest.java"))
                .containsExactly("presentation/src/main/java/com/northgate/quoting/request/CreateQuoteRequest.java");
    }

    @Test
    void S37_AC7_no_project_of_the_application_has_tests() throws IOException {
        assertThat(files(BACKEND, "").stream().filter(file -> ("/" + file).contains("/src/test/"))).as("files in src/test").isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"pom.xml", "domain/pom.xml", "application/pom.xml", "infrastructure/pom.xml", "persistence/pom.xml",
        "migrations/pom.xml", "presentation/pom.xml", "bootstrap/pom.xml"})
    void S37_AC7_no_project_of_the_application_has_a_dependency_for_tests(String pom) throws Exception {
        assertThat(dependencies(read(BACKEND.resolve(pom))).stream().filter(dependency -> text(dependency, "scope").equals("test"))
                .map(dependency -> text(dependency, "artifactId"))).isEmpty();
    }

    @Test
    void S37_AC7_every_java_test_is_in_a_folder_of_the_table() throws IOException {
        List<String> wrong = testsOutsideAFolder(BACKEND, TESTS);
        if (!wrong.isEmpty()) {
            fail("Not in unit or integration with the package of the class that they test, nor in architecture:\n"
                    + String.join("\n", wrong));
        }
    }

    @Test
    void S37_AC7_a_test_in_another_folder_is_named(@TempDir Path folder) throws IOException {
        Path backend = folder.resolve("backend");
        Path tests = folder.resolve("tests");
        add(backend, "domain/src/main/java/com/northgate/policy/model/Policy.java");
        for (String correct : List.of("unit/com/northgate/policy/model/PolicyTest.java",
                "integration/com/northgate/policy/model/PolicyTest.java", "integration/com/northgate/support/Containers.java",
                "integration/com/northgate/acceptance/policy/PolicyAcceptanceTest.java",
                "integration/com/northgate/acceptance/Tokens.java", "architecture/com/northgate/architecture/RulesTest.java")) {
            add(tests, correct);
        }
        assertThat(testsOutsideAFolder(backend, tests)).isEmpty();

        List<String> wrong = List.of("architecture/RulesTest.java", "backend/com/northgate/acceptance/OldTest.java",
                "com/northgate/policy/model/PolicyTest.java",
                "integration/com/northgate/policy/domain/model/PolicyTest.java", "unit/com/northgate/acceptance/PolicyAcceptanceTest.java",
                "unit/com/northgate/policy/ModuleTest.java");
        for (String file : wrong) {
            add(tests, file);
        }

        assertThat(testsOutsideAFolder(backend, tests)).containsExactlyElementsOf(wrong);
    }

    @Test
    void S37_AC7_a_unit_test_starts_no_database_and_no_spring_context() throws IOException {
        JavaClasses tests = new ClassFileImporter().withImportOption(new ImportOption.OnlyIncludeTests()).importPackages("com.northgate");
        Set<String> unit = Set.copyOf(types(TESTS, "unit/"));
        // Without this, tests that nobody compiled would pass.
        assertThat(unit).isNotEmpty().allMatch(tests::contain);

        List<String> wrong = startsFromUnit(tests, unit);
        if (!wrong.isEmpty()) {
            fail("In unit, and use a database, a Spring context or a class of another folder. They belong to integration:\n"
                    + String.join("\n", wrong));
        }
    }

    @Test
    void S37_AC7_a_unit_test_that_starts_something_is_named(@TempDir Path folder) throws IOException {
        Map<String, String> wrong = new TreeMap<>(Map.of(
                "ContainerTest", "org.testcontainers.postgresql.PostgreSQLContainer database;",
                "SpringBootTestTest", "@org.springframework.boot.test.context.SpringBootTest static class Inner {}",
                "PropertiesTest", "void set(org.springframework.test.context.DynamicPropertyRegistry registry) {}",
                "ApplicationTest", "Object start() { return org.springframework.boot.SpringApplication.run(Object.class); }",
                "BuilderTest", "Object start() { return new org.springframework.boot.builder.SpringApplicationBuilder(); }",
                "ContextTest", "Object start() { return new org.springframework.context.annotation.AnnotationConfigApplicationContext(); }",
                "RunnerTest", "Object start() { return new org.springframework.boot.test.context.runner.ApplicationContextRunner(); }",
                "NestedTest", "class Nested { Runnable run() { return () -> new com.northgate.support.Helper().toString(); } }",
                "AcceptanceTest", "Object client() { return new com.northgate.acceptance.Client(); }"));
        Map<String, String> sources = new TreeMap<>();
        wrong.forEach((name, body) -> sources.put("com.northgate.evalviolation.model." + name, "class " + name + " { " + body + " }"));
        sources.put("com.northgate.support.Helper", "public class Helper {}");
        sources.put("com.northgate.acceptance.Client", "public class Client {}");
        // What starts nothing. The class of integration may start everything.
        sources.put("com.northgate.evalviolation.model.MockMvcTest", "class MockMvcTest { Object mvc() { return "
                + "org.springframework.test.web.servlet.setup.MockMvcBuilders.standaloneSetup(new Object()).build(); } }");
        sources.put("com.northgate.evalviolation.model.OutputTest",
                "@org.junit.jupiter.api.extension.ExtendWith(org.springframework.boot.test.system.OutputCaptureExtension.class) "
                        + "class OutputTest {}");
        sources.put("com.northgate.evalviolation.jpa.StoredTest",
                "class StoredTest { org.testcontainers.postgresql.PostgreSQLContainer database; }");
        Set<String> unit = new TreeSet<>(sources.keySet());
        unit.removeIf(type -> !type.startsWith("com.northgate.evalviolation.model."));

        List<String> found = startsFromUnit(compiled(folder, sources), unit);

        assertThat(found.stream().map(line -> line.substring(line.lastIndexOf('.', line.indexOf(' ')) + 1, line.indexOf(' '))).distinct())
                .containsExactlyElementsOf(wrong.keySet());
        assertThat(found).anyMatch(line -> line.endsWith(
                ".ContextTest uses org.springframework.context.annotation.AnnotationConfigApplicationContext"));
    }

    @Test
    void S21_nothing_outside_persistence_uses_its_classes() {
        assertThat(usesOfPersistence(product())).isEmpty();
    }

    /** Persistence may use itself. The class of another folder may not use it. */
    @Test
    void S21_a_use_of_persistence_from_outside_is_named(@TempDir Path folder) throws IOException {
        Path patch = folder.resolve("use.patch");
        Files.writeString(patch, """
                +++ b/com/northgate/evalviolation/entity/EvalRow.java
                +package com.northgate.evalviolation.entity;
                +
                +public class EvalRow {}
                +++ b/com/northgate/evalviolation/jpa/EvalAdapter.java
                +package com.northgate.evalviolation.jpa;
                +
                +import com.northgate.evalviolation.entity.EvalRow;
                +
                +public record EvalAdapter(EvalRow row) {}
                +++ b/com/northgate/evalviolation/configuration/EvalConfiguration.java
                +package com.northgate.evalviolation.configuration;
                +
                +import com.northgate.evalviolation.entity.EvalRow;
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
        return c.getPackageName().matches("com\\.northgate\\.\\w+\\.(entity|jpa)(\\..+)?");
    }

    private static JavaClasses product() {
        return new ClassFileImporter().withImportOption(new ImportOption.DoNotIncludeTests()).importPackages("com.northgate");
    }

    /** Not below the main sources of a project, or in a folder that only other projects have. */
    private static List<String> filesOutsideTheirProject(Path backend) throws IOException {
        List<String> wrong = new ArrayList<>();
        for (String file : files(backend, ".java")) {
            var parts = SOURCE.matcher(file);
            boolean correct = parts.matches() && FOLDERS.containsKey(parts.group(1))
                    && (FOLDERS.get(parts.group(1)).matcher(parts.group(2)).matches()
                            || FOLDERS.values().stream().noneMatch(folders -> folders.matcher(parts.group(2)).matches()));
            if (!correct) {
                wrong.add(file);
            }
        }
        return wrong;
    }

    private static List<String> filesOutsideAFolder(Path backend) throws IOException {
        List<String> wrong = new ArrayList<>();
        for (String file : files(backend, ".java")) {
            var parts = SOURCE.matcher(file);
            if (!parts.matches() || !FOLDERS.containsKey(parts.group(1))
                    || !FOLDERS.get(parts.group(1)).matcher(parts.group(2)).matches()) {
                wrong.add(file);
            }
        }
        return wrong;
    }

    private static List<String> classesWithALayerInTheirPackage(JavaClasses classes) {
        return classes.stream()
                .filter(c -> Stream.of(c.getPackageName().split("\\.")).anyMatch(NOT_IN_A_PACKAGE::contains))
                .map(JavaClass::getName).sorted().toList();
    }

    /** From the files: in the compiled classes two projects look like one. */
    private static List<String> packagesOfSeveralProjects(Path backend) throws IOException {
        Map<String, Set<String>> projects = new TreeMap<>();
        for (String file : files(backend, ".java")) {
            var parts = SOURCE.matcher(file);
            if (parts.matches() && !parts.group(2).equals("app")) {
                projects.computeIfAbsent("com.northgate." + parts.group(2).replace('/', '.'), name -> new TreeSet<>()).add(parts.group(1));
            }
        }
        return projects.entrySet().stream().filter(entry -> entry.getValue().size() > 1)
                .map(entry -> entry.getKey() + " in " + entry.getValue()).toList();
    }

    /** The packages of the product, {@code support} for helpers, and {@code acceptance} for the tests of the verifier. */
    private static List<String> testsOutsideAFolder(Path backend, Path tests) throws IOException {
        Set<String> packages = new TreeSet<>();
        for (String file : files(backend, ".java")) {
            var parts = SOURCE.matcher(file);
            if (parts.matches()) {
                packages.add(parts.group(2));
            }
        }
        Pattern place = Pattern.compile("(unit|integration)/com/northgate/(.+)/\\w+\\.java");
        List<String> wrong = new ArrayList<>();
        for (String file : files(tests, ".java")) {
            var parts = place.matcher(file);
            boolean correct = file.matches("architecture/com/northgate/architecture/\\w+\\.java")
                    || parts.matches() && (packages.contains(parts.group(2))
                            || parts.group(1).equals("integration") && parts.group(2).matches("support|acceptance(/.+)?"));
            if (!correct) {
                wrong.add(file);
            }
        }
        return wrong;
    }

    /** What the classes in {@code unit} use and may not. A nested class counts as the one of its file. */
    private static List<String> startsFromUnit(JavaClasses tests, Set<String> unit) {
        Set<String> found = new TreeSet<>();
        for (JavaClass test : tests) {
            String file = fileOf(test);
            if (!unit.contains(file)) {
                continue;
            }
            for (Dependency dependency : test.getDirectDependenciesFromSelf()) {
                JavaClass used = dependency.getTargetClass().getBaseComponentType();
                boolean testOfAnotherFolder = tests.contain(used.getName()) && !unit.contains(fileOf(used));
                if (testOfAnotherFolder || startsSomething(used)) {
                    found.add(file + " uses " + used.getName());
                }
            }
        }
        return List.copyOf(found);
    }

    private static boolean startsSomething(JavaClass used) {
        String name = used.getName();
        return Stream.of("org.testcontainers.", "org.springframework.boot.test.context.", "org.springframework.test.context.")
                        .anyMatch(name::startsWith)
                || Set.of("org.springframework.boot.SpringApplication", "org.springframework.boot.builder.SpringApplicationBuilder")
                        .contains(name)
                || used.isAssignableTo("org.springframework.context.ApplicationContext");
    }

    /** The name that the file of the class has. */
    private static String fileOf(JavaClass c) {
        String file = c.getSource().flatMap(source -> source.getFileName()).orElse(c.getSimpleName());
        return c.getPackageName() + "." + file.replaceAll("\\.java$", "");
    }

    /** Compiles small examples: the full name of each class and its source without the package. */
    private static JavaClasses compiled(Path folder, Map<String, String> sources) throws IOException {
        StringBuilder text = new StringBuilder();
        new TreeMap<>(sources).forEach((type, source) -> text.append("+++ b/").append(type.replace('.', '/')).append(".java\n+package ")
                .append(type, 0, type.lastIndexOf('.')).append(";\n+").append(source).append('\n'));
        Path patch = folder.resolve("examples.patch");
        Files.writeString(patch, text);
        return new ClassFileImporter().importPath(ArchitectureTest.compilePatch(patch, folder));
    }

    /** The full names of the classes of the files below the start. */
    private static List<String> types(Path folder, String start) throws IOException {
        return files(folder, ".java").stream().filter(file -> file.startsWith(start))
                .map(file -> file.substring(start.length(), file.length() - ".java".length()).replace('/', '.')).toList();
    }

    /** The filter of PIT for the domain: the only one outside the executions, where S43 has its parts. */
    private static List<Pattern> filterOfTheDomain(Element pom, String name) {
        List<Element> filters = outsideExecutions(pom, name);
        assertThat(filters).as(name + " in prueba/tests/pom.xml, outside the executions").hasSize(1);
        List<Pattern> filter = filter(filters.getFirst());
        assertThat(filter).as(name).isNotEmpty();
        return filter;
    }

    /** A filter of PIT, where * is any text. */
    private static List<Pattern> filter(Element filter) {
        return texts(filter.getElementsByTagName("param")).stream()
                .map(param -> Pattern.compile(("\\Q" + param + "\\E").replace("*", "\\E.*\\Q"))).toList();
    }

    private static List<Element> outsideExecutions(Element pom, String name) {
        return elements(pom, name).stream().filter(element -> ancestor(element, "execution") == null).toList();
    }

    /** What each part of S43 mutates, and nothing else: another class could hide a weak one. */
    private static final Map<String, Pattern> PARTS = new TreeMap<>(Map.of(
            "money", Pattern.compile("com\\.northgate\\.shared\\.Money"),
            "use-cases", Pattern.compile("com\\.northgate\\.(policy|quoting)\\.service\\.\\w+"),
            "problem-advice", Pattern.compile("com\\.northgate\\.app\\.error\\.ProblemAdvice")));

    private static List<String> problemsOfTheParts(Element pom, Set<String> product, List<String> unit, List<String> integration) {
        List<String> problems = new ArrayList<>();
        Map<String, Integer> times = new TreeMap<>();
        PARTS.keySet().forEach(part -> times.put(part, 0));
        for (Element execution : elements(pom, "execution")) {
            if (!text(ancestor(execution, "plugin"), "artifactId").equals("pitest-maven")) {
                continue;
            }
            String id = text(execution, "id");
            if (!PARTS.containsKey(id)) {
                problems.add(id + " is not a part");
                continue;
            }
            times.merge(id, 1, Integer::sum);
            Element profile = ancestor(execution, "profile");
            if (profile == null || !text(profile, "id").equals("quality")) {
                problems.add(id + " is not in the profile quality");
            }
            expect(problems, id + " runs in the phase ", texts(execution.getElementsByTagName("phase")), "test");
            expect(problems, id + " runs the goals ", texts(execution.getElementsByTagName("goal")), "mutationCoverage");
            expect(problems, id + " has the limit ", texts(execution.getElementsByTagName("mutationThreshold")), "85");

            List<Pattern> classes = filterOfAPart(problems, execution, id, "targetClasses");
            for (String type : new TreeSet<>(product)) {
                boolean wanted = PARTS.get(id).matcher(type).matches();
                if (wanted != matches(classes, type)) {
                    problems.add(id + (wanted ? " leaves out " : " also mutates ") + type);
                }
            }
            List<Pattern> tests = filterOfAPart(problems, execution, id, "targetTests");
            if (unit.stream().noneMatch(type -> matches(tests, type))) {
                problems.add(id + " runs no test of unit");
            }
            // PIT starts its tests again for each mutation, and these start a container.
            integration.stream().filter(type -> matches(tests, type)).forEach(type -> problems.add(id + " runs " + type + " of integration"));
        }
        times.forEach((id, count) -> {
            if (count != 1) {
                problems.add(id + (count == 0 ? " is missing" : " is there " + count + " times"));
            }
        });
        return problems;
    }

    private static void expect(List<String> problems, String what, List<String> found, String wanted) {
        if (!found.equals(List.of(wanted))) {
            problems.add(what + found);
        }
    }

    /** Without "override" Maven joins the list with the one of the domain. */
    private static List<Pattern> filterOfAPart(List<String> problems, Element execution, String id, String name) {
        List<Element> filters = elements(execution, name);
        if (filters.size() != 1) {
            problems.add(id + " has " + filters.size() + " " + name);
            return List.of();
        }
        if (!filters.getFirst().getAttribute("combine.self").equals("override")) {
            problems.add(id + " adds its " + name + " to the ones of the domain");
        }
        return filter(filters.getFirst());
    }

    /** The full names of the classes of every project of the application. */
    private static Set<String> productTypes() throws IOException {
        Set<String> found = new TreeSet<>();
        for (String project : MAY_USE.keySet()) {
            found.addAll(types(BACKEND, project + "/src/main/java/"));
        }
        return found;
    }

    private static boolean matches(List<Pattern> filter, String type) {
        return filter.stream().anyMatch(pattern -> pattern.matcher(type).matches());
    }

    /** The modules that the project itself has, or the ones of its profiles. */
    private static List<String> modules(Element pom, String owner) {
        return moduleNodes(pom, owner).stream().map(module -> module.getTextContent().strip()).toList();
    }

    private static List<Element> moduleNodes(Element pom, String owner) {
        NodeList all = pom.getElementsByTagName("module");
        List<Element> found = new ArrayList<>();
        for (int i = 0; i < all.getLength(); i++) {
            if (all.item(i).getParentNode().getParentNode().getNodeName().equals(owner)) {
                found.add((Element) all.item(i));
            }
        }
        return found;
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

    private static String textOf(Element element) {
        return element.getTextContent().strip();
    }

    private static List<Element> elements(Element parent, String name) {
        NodeList all = parent.getElementsByTagName(name);
        List<Element> found = new ArrayList<>();
        for (int i = 0; i < all.getLength(); i++) {
            found.add((Element) all.item(i));
        }
        return found;
    }

    /** The nearest element around it with this name, or null. */
    private static Element ancestor(Element element, String name) {
        Node parent = element.getParentNode();
        while (parent != null && !parent.getNodeName().equals(name)) {
            parent = parent.getParentNode();
        }
        return (Element) parent;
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
