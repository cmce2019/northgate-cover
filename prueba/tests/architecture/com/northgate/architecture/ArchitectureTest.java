package com.northgate.architecture;

import static org.junit.jupiter.api.Assertions.fail;

import com.northgate.acceptance.Postgres;
import com.northgate.app.NorthgateApplication;
import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import com.tngtech.archunit.lang.ArchRule;
import java.util.ArrayList;
import java.util.List;
import java.util.stream.Stream;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;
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
}
