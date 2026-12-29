package com.northgate.architecture;

import static org.assertj.core.api.Assertions.assertThat;

import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

/** The checks of payloads that several modules use (S55). {@link ProjectLayoutTest} keeps every other folder of {@code shared} closed. */
@Tag("architecture")
class SharedValidationTest {

    private static final String PACKAGE = "com.northgate.shared.validation.";
    private static final List<String> CHECKS = List.of("ReadableText", "MaxCharacters", "IsoDate");

    @Test
    void S55_AC1_each_check_exists_once_and_the_payloads_of_both_modules_use_it() throws IOException {
        Map<String, List<String>> places = new TreeMap<>();
        Map<String, List<String>> expected = new TreeMap<>();
        for (String check : CHECKS) {
            places.put(check, ProjectLayoutTest.files(ProjectLayoutTest.BACKEND, "/" + check + ".java"));
            expected.put(check, List.of("presentation/src/main/java/com/northgate/shared/validation/" + check + ".java"));
        }
        assertThat(places).isEqualTo(expected);

        // From the compiled classes: an import that nothing needs is not a use.
        JavaClasses product = new ClassFileImporter().withImportOption(new ImportOption.DoNotIncludeTests()).importPackages("com.northgate");
        List<String> unused = new ArrayList<>();
        for (String module : List.of("policy", "quoting")) {
            for (String check : CHECKS) {
                boolean used = product.stream().filter(c -> c.getPackageName().equals("com.northgate." + module + ".request"))
                        .flatMap(c -> c.getDirectDependenciesFromSelf().stream())
                        .anyMatch(dependency -> dependency.getTargetClass().getName().equals(PACKAGE + check));
                if (!used) {
                    unused.add(module + " does not use " + check);
                }
            }
        }
        assertThat(unused).isEmpty();
    }

    /** Also not what a module offers to the others in its {@code contract}: a check that needs it belongs to a module. */
    @ParameterizedTest
    @CsvSource({"policy, contract, request", "quoting, contract, request", "rating, contract, service", "app, error, validation"})
    void S55_AC3_a_shared_check_that_uses_a_module_or_app_breaks_ARC_3(String part, String one, String other, @TempDir Path folder)
            throws IOException {
        String first = "com.northgate." + part + "." + one + ".";
        String second = "com.northgate." + part + "." + other + ".";
        JavaClasses classes = compiled(folder, Map.of(
                first + "First", "public class First {}",
                second + "Second", "public class Second {}",
                PACKAGE + "UsesFirst", "public record UsesFirst(" + first + "First used) {}",
                PACKAGE + "UsesSecond", "public class UsesSecond { Object made() { return new " + second + "Second(); } }",
                PACKAGE + "Correct", """
                        @jakarta.validation.Constraint(validatedBy = Correct.Validator.class)
                        public @interface Correct {
                            String message() default "Is wrong.";
                            Class<?>[] groups() default {};
                            Class<? extends jakarta.validation.Payload>[] payload() default {};
                            final class Validator implements jakarta.validation.ConstraintValidator<Correct, String> {
                                @Override
                                public boolean isValid(String text, jakarta.validation.ConstraintValidatorContext context) {
                                    return text == null;
                                }
                            }
                        }
                        """));
        assertThat(classes.contain(PACKAGE + "Correct$Validator")).isTrue();

        List<String> broken = ArchitectureRules.BY_ID.get("ARC-3").stream()
                .flatMap(rule -> rule.allowEmptyShould(true).evaluate(classes).getFailureReport().getDetails().stream()).toList();

        assertThat(broken).anyMatch(line -> line.contains(PACKAGE + "UsesFirst") && line.contains(first + "First"))
                .anyMatch(line -> line.contains(PACKAGE + "UsesSecond") && line.contains(second + "Second"))
                .noneMatch(line -> line.contains(PACKAGE + "Correct"));
    }

    /** Compiles small examples: the full name of each class and its source without the package. */
    private static JavaClasses compiled(Path folder, Map<String, String> sources) throws IOException {
        StringBuilder text = new StringBuilder();
        new TreeMap<>(sources).forEach((type, source) -> {
            text.append("+++ b/").append(type.replace('.', '/')).append(".java\n");
            text.append("+package ").append(type, 0, type.lastIndexOf('.')).append(";\n");
            source.lines().forEach(line -> text.append('+').append(line).append('\n'));
        });
        Path patch = Files.writeString(folder.resolve("examples.patch"), text);
        return new ClassFileImporter().importPath(ArchitectureTest.compilePatch(patch, folder));
    }
}
