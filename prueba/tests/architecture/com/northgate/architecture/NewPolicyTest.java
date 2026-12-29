package com.northgate.architecture;

import static org.assertj.core.api.Assertions.assertThat;

import com.tngtech.archunit.core.domain.JavaClass;
import com.tngtech.archunit.core.domain.JavaClasses;
import com.tngtech.archunit.core.domain.JavaModifier;
import com.tngtech.archunit.core.importer.ClassFileImporter;
import com.tngtech.archunit.core.importer.ImportOption;
import java.util.List;
import java.util.Set;
import java.util.TreeSet;
import java.util.stream.Collectors;
import org.junit.jupiter.api.Tag;
import org.junit.jupiter.api.Test;

/** A new policy is made in one place (S60). */
@Tag("architecture")
class NewPolicyTest {

    private static final String POLICY = "com.northgate.policy.";
    private static final String FACTORY = POLICY + "service.PolicyFactory";
    private static final String TRANSACTIONS = POLICY + "service.IssueTransactions";

    @Test
    void S60_AC1_only_the_factory_makes_a_new_policy_and_the_transaction_does_not_get_what_it_needs() {
        JavaClasses product = new ClassFileImporter().withImportOption(new ImportOption.DoNotIncludeTests())
                .importPackages("com.northgate");

        // A call in a lambda and a method reference count too.
        Set<String> makers = product.get(POLICY + "model.Policy").getAccessesToSelf().stream()
                .filter(access -> access.getTarget().getName().equals("issueFrom"))
                .map(access -> access.getOriginOwner().getName())
                .collect(Collectors.toCollection(TreeSet::new));
        assertThat(makers).as("classes that call Policy.issueFrom").containsExactly(FACTORY);

        assertThat(product.get(FACTORY).getModifiers()).as("PolicyFactory is visible only in its package")
                .doesNotContain(JavaModifier.PUBLIC, JavaModifier.PROTECTED, JavaModifier.PRIVATE);

        JavaClass transactions = product.get(TRANSACTIONS);
        assertThat(transactions.getConstructors()).as("constructors of IssueTransactions").singleElement()
                .satisfies(constructor -> assertThat(constructor.getRawParameterTypes()).extracting(JavaClass::getName)
                        .containsExactlyInAnyOrder(
                                POLICY + "port.OperationLog",
                                "com.northgate.quoting.contract.QuoteConversion",
                                POLICY + "repository.PolicyRepository",
                                POLICY + "port.IdempotencyRepository",
                                FACTORY,
                                "java.time.Clock",
                                "java.time.ZoneId"));

        // With the classes inside it, such as its Request.
        Set<String> used = product.stream()
                .filter(type -> type.getName().equals(TRANSACTIONS) || type.getName().startsWith(TRANSACTIONS + "$"))
                .flatMap(type -> type.getDirectDependenciesFromSelf().stream())
                .map(dependency -> dependency.getTargetClass().getName())
                .collect(Collectors.toCollection(TreeSet::new));
        assertThat(used).as("classes that IssueTransactions uses").contains(FACTORY)
                .doesNotContainAnyElementsOf(List.of(
                        POLICY + "port.PolicyNumbers", POLICY + "port.IdGenerator", POLICY + "port.CurrentAgent"));
    }
}
