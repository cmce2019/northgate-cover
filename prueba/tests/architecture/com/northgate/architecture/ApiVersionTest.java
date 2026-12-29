package com.northgate.architecture;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.fail;

import com.tngtech.archunit.core.domain.JavaAnnotation;
import com.tngtech.archunit.core.domain.JavaClass;
import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.domain.JavaMethod;
import com.tngtech.archunit.core.domain.properties.CanBeAnnotated;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.stream.Stream;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** The version of the API is written in one place, and each controller says only its own path and its version (S36). */
@Tag("architecture")
class ApiVersionTest {

    private static final Path ROOT = ProjectLayoutTest.BACKEND.resolve("../../..").normalize();
    private static final String BACKEND = "prueba/src/backend/";
    private static final String CONTRACT = "prueba/especificacion/openapi.yaml";
    private static final String NGINX = "prueba/src/frontend/nginx/default.conf";
    private static final String PAGE = "prueba/src/frontend/src/app/core/api-address.ts";
    private static final String SETTINGS = BACKEND + "bootstrap/src/main/resources/application.yaml";
    private static final String VERSIONS = BACKEND + "presentation/src/main/java/com/northgate/app/version/ApiVersions.java";

    /** Where the number must be, with the line around it. A file that has none would make the comparison empty. */
    private static final Map<String, Pattern> PLACES = Map.of(
            SETTINGS, Pattern.compile("\\s*base-path: /api/v\\d+"),
            NGINX, Pattern.compile(".*/api/v\\d+/health\\b.*"),
            "compose.yaml", Pattern.compile(".*/api/v\\d+/health\\b.*"),
            CONTRACT, Pattern.compile("\\s*- url: /api/v\\d+"),
            PAGE, Pattern.compile("export const API = '/api/v\\d+';"));
    /** The example of an error in the contract is the answer of one request, so it has a complete address. */
    private static final Pattern EXAMPLE = Pattern.compile("\\s*instance: /api/v\\d+/\\w+");

    /** They have the address of the health check in many forms, so only the number counts. Both must be there. */
    private static final List<String> CLOUD = List.of("extras/infra", "extras/deploy");
    private static final Pattern CLOUD_FILE = Pattern.compile("(?!(.*/)?\\.).*\\.(tf|yaml|sh|md)");

    private static final Pattern VERSION = Pattern.compile("/api/v(\\d+)");
    private static final String MAPPING = "org.springframework.web.bind.annotation.RequestMapping";
    private static final String CONTROLLER = "org.springframework.stereotype.Controller";
    private static final Pattern PREFIX = Pattern.compile("/?api(/.*)?");

    @Test
    void S36_AC2_every_controller_has_a_version_and_only_its_own_path() {
        JavaClasses product = new ClassFileImporter().withImportOption(new ImportOption.DoNotIncludeTests())
                .importPackages("com.northgate");
        assertThat(product.stream().filter(ApiVersionTest::isController)).as("controllers of the application").isNotEmpty();

        List<String> wrong = wrongControllers(product);
        if (!wrong.isEmpty()) {
            fail("A controller says only its own path and its version, such as path = \"/policies\", version = \"1\":\n"
                    + String.join("\n", wrong));
        }
    }

    @Test
    void S36_AC2_a_controller_without_a_version_or_with_the_prefix_is_named(@TempDir Path folder) throws IOException {
        Map<String, String> examples = new TreeMap<>(Map.of(
                "NoVersion", "@RestController @RequestMapping(\"/a\") class NoVersion {}",
                "NoMapping", "@RestController class NoMapping { @GetMapping(\"/a\") void a() {} }",
                "VersionOfAMethod", "@RestController @RequestMapping(\"/a\") class VersionOfAMethod {"
                        + " @GetMapping(version = \"1\") void a() {} }",
                "PrefixOfTheClass", "@RestController @RequestMapping(path = \"/api/v1/a\", version = \"1\") class PrefixOfTheClass {}",
                "PrefixInValue", "@RestController @RequestMapping(value = {\"/a\", \"api/a\"}, version = \"1\") class PrefixInValue {}",
                "PrefixOfAMethod", "@RestController @RequestMapping(path = \"/a\", version = \"1\") class PrefixOfAMethod {"
                        + " @PostMapping(\"/api/v1/a\") void a() {} }",
                "PrefixInAConstant", "@Controller @RequestMapping(path = PrefixInAConstant.PATH, version = \"1\") class PrefixInAConstant {"
                        + " static final String PATH = \"/api/{version}/a\"; }",
                // Correct: also a later version of one method, and a path that only looks like the prefix.
                "Correct", "@RestController @RequestMapping(path = \"/a\", version = \"1\") class Correct {"
                        + " @GetMapping(\"/{id}\") void first() {} @GetMapping(path = \"/{id}\", version = \"2\") void second() {}"
                        + " @GetMapping(\"/apiary\") void other() {} }",
                "NoController", "class NoController { String path = \"/api/v1/a\"; }"));
        var patch = new StringBuilder();
        examples.forEach((name, source) -> patch.append("+++ b/com/northgate/evalviolation/controller/").append(name).append(".java\n")
                .append("+package com.northgate.evalviolation.controller;\n+import org.springframework.stereotype.Controller;\n")
                .append("+import org.springframework.web.bind.annotation.*;\n+").append(source).append('\n'));
        Path file = Files.writeString(folder.resolve("examples.patch"), patch);

        List<String> wrong = wrongControllers(new ClassFileImporter().importPath(ArchitectureTest.compilePatch(file, folder)));

        String place = "com.northgate.evalviolation.controller.";
        assertThat(wrong).containsExactly(
                place + "NoMapping has no version in its @RequestMapping",
                place + "NoVersion has no version in its @RequestMapping",
                place + "PrefixInAConstant has the prefix of the API in /api/{version}/a",
                place + "PrefixInValue has the prefix of the API in api/a",
                place + "PrefixOfAMethod has the prefix of the API in /api/v1/a",
                place + "PrefixOfTheClass has the prefix of the API in /api/v1/a",
                place + "VersionOfAMethod has no version in its @RequestMapping");
    }

    /** Comments count: they are the first thing that is out of date. */
    @Test
    void S36_AC2_S36_AC6_the_number_of_the_version_is_only_where_it_must_be() throws IOException {
        List<String> wrong = wrongPlaces(ROOT);
        if (!wrong.isEmpty()) {
            fail("The version of the API belongs to ApiVersions. " + wrong.size() + " places:\n" + String.join("\n", wrong));
        }
    }

    @Test
    void S36_AC2_S36_AC6_another_place_and_another_number_are_named(@TempDir Path root) throws IOException {
        write(root, VERSIONS, "/** From /api/v1. */\nString HEALTH = \"/api/v1/health\";\n");
        write(root, SETTINGS, "web:\n  base-path: /api/v1\n");
        write(root, NGINX, "map $a $b {\n    \"~^200 /api/v1/health(/|$)\" 0;\n}\nlocation /api/ {}\n");
        write(root, "compose.yaml", "      test: [\"CMD\", \"wget\", \"http://127.0.0.1:8080/api/v1/health\"]\n");
        write(root, CONTRACT, "servers:\n  - url: /api/v1\n        instance: /api/v1/quotes\n");
        write(root, PAGE, "export const API = '/api/v1';\n");
        String nothingInDeploy = "extras/deploy: no file has the address of the health check";
        // The place from before S64 does not count.
        write(root, "deploy/base/api.yaml", "path: /api/v1/health/liveness\n");
        write(root, "infra/container-apps/main.tf", "path = \"/api/v1/health/liveness\"\n");
        assertThat(wrongPlaces(root)).as("without both folders")
                .containsExactly(nothingInDeploy, "extras/infra: no file has the address of the health check");
        write(root, "extras/infra/README.md", "None.\n");
        write(root, "extras/deploy/README.md", "None.\n");
        assertThat(wrongPlaces(root)).as("without the address in them")
                .containsExactly(nothingInDeploy, "extras/infra: no file has the address of the health check");
        write(root, "extras/infra/container-apps/main.tf", "path = \"/api/v1/health/liveness\"\n");
        String controller = BACKEND + "presentation/src/main/java/com/northgate/policy/controller/PolicyController.java";
        write(root, controller, "@RequestMapping(path = \"/policies\", version = \"1\")\n");
        assertThat(wrongPlaces(root)).containsExactly(nothingInDeploy);

        write(root, "extras/infra/aks/.terraform/modules/README.md", "/api/v3/health\n");
        write(root, "extras/infra/lock.json", "/api/v3/health\n");
        assertThat(wrongPlaces(root)).as("files that nobody wrote here").containsExactly(nothingInDeploy);
        write(root, "extras/deploy/base/api.yaml", "path: /api/v1/health/liveness\n");
        assertThat(wrongPlaces(root)).isEmpty();

        write(root, "extras/infra/README.md", "curl /api/v1/health /api/v2/health\n");
        write(root, "extras/infra/container-apps/main.tf", "# None.\n");
        write(root, "extras/deploy/base/api.yaml", "\npath: /api/v2/health/liveness\n");
        write(root, "extras/deploy/cluster.sh", "curl /api/v3/health\n");
        write(root, controller, "\n// Below /api/v1.\nString PATH = \"/api/v2/policies\";\n");
        write(root, SETTINGS, "web:\n  base-path: /api/v1\n# See /api/v1.\n");
        write(root, NGINX, "\"~^200 /api/v1/health(/|$)\" 0;\nlocation /api/v1/ {}\n");
        write(root, "compose.yaml", "      test: [\"CMD\", \"wget\", \"http://127.0.0.1:8080/health\"]\n");
        write(root, CONTRACT, "servers:\n  - url: /api/v2\n");

        assertThat(wrongPlaces(root)).containsExactly(
                "compose.yaml: the version is not where it must be",
                "extras/deploy/base/api.yaml:2: version 2, and the application has 1",
                "extras/deploy/cluster.sh:1: version 3, and the application has 1",
                "extras/infra/README.md:1 (2): version 2, and the application has 1",
                CONTRACT + ":2: version 2, and the application has 1",
                SETTINGS + ":3: # See /api/v1.",
                controller + ":2: // Below /api/v1.",
                controller + ":3: String PATH = \"/api/v2/policies\";",
                NGINX + ":2: location /api/v1/ {}");
    }

    private static boolean isController(JavaClass c) {
        return c.isMetaAnnotatedWith(CONTROLLER) || c.isMetaAnnotatedWith(MAPPING)
                || c.getMethods().stream().anyMatch(method -> method.isMetaAnnotatedWith(MAPPING));
    }

    private static List<String> wrongControllers(JavaClasses classes) {
        var wrong = new TreeSet<String>();
        for (JavaClass c : classes) {
            if (!isController(c)) {
                continue;
            }
            // Only the one of the class: the prefix is for controllers, not for methods.
            boolean hasVersion = c.tryGetAnnotationOfType(MAPPING).flatMap(mapping -> mapping.get("version"))
                    .filter(version -> !version.toString().isBlank()).isPresent();
            if (!hasVersion) {
                wrong.add(c.getName() + " has no version in its @RequestMapping");
            }
            Stream.concat(Stream.of(c), c.getMethods().stream()).flatMap(ApiVersionTest::paths)
                    .filter(path -> PREFIX.matcher(path).matches())
                    .forEach(path -> wrong.add(c.getName() + " has the prefix of the API in " + path));
        }
        return List.copyOf(wrong);
    }

    /** Of {@code @RequestMapping} and of the short ones, such as {@code @GetMapping}. */
    private static Stream<String> paths(CanBeAnnotated annotated) {
        List<JavaAnnotation<?>> mappings = new ArrayList<>();
        switch (annotated) {
            case JavaClass c -> mappings.addAll(c.getAnnotations());
            case JavaMethod method -> mappings.addAll(method.getAnnotations());
            default -> throw new IllegalArgumentException(annotated.toString());
        }
        return mappings.stream()
                .filter(mapping -> mapping.getRawType().getName().equals(MAPPING) || mapping.getRawType().isMetaAnnotatedWith(MAPPING))
                .flatMap(mapping -> Stream.of("value", "path").flatMap(name -> mapping.get(name).stream()))
                .flatMap(paths -> paths instanceof Object[] several ? Stream.of(several) : Stream.of(paths))
                .map(Object::toString);
    }

    /** The main files of the backend, the four files outside it that must have the same number, and the folders of {@link #CLOUD}. */
    private static List<String> wrongPlaces(Path root) throws IOException {
        List<String> files = new ArrayList<>(ProjectLayoutTest.files(root.resolve(BACKEND), "").stream()
                .filter(file -> file.contains("src/main/")).map(BACKEND::concat).toList());
        files.addAll(List.of(CONTRACT, NGINX, PAGE, "compose.yaml"));
        List<String> wrong = new ArrayList<>();
        Map<String, String> numbers = new TreeMap<>();
        for (String file : files.stream().sorted().toList()) {
            boolean found = false;
            List<String> lines = Files.isRegularFile(root.resolve(file)) ? Files.readAllLines(root.resolve(file)) : List.of();
            for (int i = 0; i < lines.size(); i++) {
                String line = lines.get(i);
                Matcher version = VERSION.matcher(line);
                if (!version.find()) {
                    continue;
                }
                boolean place = PLACES.containsKey(file) && PLACES.get(file).matcher(line).matches();
                found |= place;
                if (place || file.equals(VERSIONS) || file.equals(CONTRACT) && EXAMPLE.matcher(line).matches()) {
                    numbers.put(file + ":" + (i + 1), version.group(1));
                } else {
                    wrong.add(file + ":" + (i + 1) + ": " + line.strip());
                }
            }
            if (PLACES.containsKey(file) && !found) {
                wrong.add(file + ": the version is not where it must be");
            }
        }
        for (String folder : CLOUD) {
            boolean exists = Files.isDirectory(root.resolve(folder));
            Map<String, String> found = new TreeMap<>();
            for (String file : exists ? ProjectLayoutTest.files(root.resolve(folder), "") : List.<String>of()) {
                List<String> lines = CLOUD_FILE.matcher(file).matches() ? Files.readAllLines(root.resolve(folder).resolve(file)) : List.of();
                for (int i = 0; i < lines.size(); i++) {
                    Matcher version = VERSION.matcher(lines.get(i));
                    for (int n = 1; version.find(); n++) {
                        found.put(folder + "/" + file + ":" + (i + 1) + (n > 1 ? " (" + n + ")" : ""), version.group(1));
                    }
                }
            }
            if (found.isEmpty()) {
                wrong.add(folder + ": no file has the address of the health check");
            }
            numbers.putAll(found);
        }
        // The one that the running application has.
        String expected = numbers.entrySet().stream().filter(entry -> entry.getKey().startsWith(SETTINGS + ":"))
                .map(Map.Entry::getValue).findFirst().orElse("none");
        numbers.forEach((place, number) -> {
            if (!number.equals(expected)) {
                wrong.add(place + ": version " + number + ", and the application has " + expected);
            }
        });
        return wrong.stream().sorted().toList();
    }

    private static void write(Path root, String file, String text) throws IOException {
        Path path = root.resolve(file);
        Files.createDirectories(path.getParent());
        Files.writeString(path, text);
    }
}
