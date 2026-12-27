package com.northgate.architecture;

import static com.tngtech.archunit.base.DescribedPredicate.describe;
import static com.tngtech.archunit.base.DescribedPredicate.not;
import static com.tngtech.archunit.core.domain.JavaClass.Predicates.resideInAnyPackage;
import static com.tngtech.archunit.core.domain.properties.CanBeAnnotated.Predicates.metaAnnotatedWith;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.classes;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noClasses;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noFields;
import static com.tngtech.archunit.lang.syntax.ArchRuleDefinition.noMethods;
import static com.tngtech.archunit.library.dependencies.SlicesRuleDefinition.slices;

import com.tngtech.archunit.base.DescribedPredicate;
import com.tngtech.archunit.core.domain.AccessTarget;
import com.tngtech.archunit.core.domain.AccessTarget.CodeUnitAccessTarget;
import com.tngtech.archunit.core.domain.Dependency;
import com.tngtech.archunit.core.domain.JavaAccess;
import com.tngtech.archunit.core.domain.JavaAnnotation;
import com.tngtech.archunit.core.domain.JavaClass;
import com.tngtech.archunit.core.domain.JavaCodeUnit;
import com.tngtech.archunit.core.domain.JavaField;
import com.tngtech.archunit.core.domain.JavaFieldAccess.AccessType;
import com.tngtech.archunit.core.domain.JavaMethod;
import com.tngtech.archunit.core.domain.JavaModifier;
import com.tngtech.archunit.core.domain.JavaType;
import com.tngtech.archunit.core.domain.properties.CanBeAnnotated;
import com.tngtech.archunit.lang.ArchCondition;
import com.tngtech.archunit.lang.ArchRule;
import com.tngtech.archunit.lang.ConditionEvents;
import com.tngtech.archunit.lang.SimpleConditionEvent;
import java.util.Arrays;
import java.util.Collection;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Stream;

/**
 * The ARC rules of .claude/rules/backend-architecture.md that ArchUnit can check. ARC-9 and ARC-12 need a database and
 * are in {@link ArchitectureTest}. Every rule passes when no class matches it, because modules appear story by story.
 */
final class ArchitectureRules {

    private static final String ROOT = "com.northgate";
    private static final Set<String> NOT_MODULES = Set.of("", "app", "shared");
    private static final String SPRING_DATA_REPOSITORY = "org.springframework.data.repository.Repository";

    /**
     * The layer of each folder of a module (S37). {@code service} is the only one of two layers: see {@link #layerOf}. A folder
     * that is not here is in no layer, and breaks ARC-1. {@link ProjectLayoutTest} keeps every folder in the project of its layer.
     */
    private static final Map<String, String> LAYER_OF_FOLDER = Map.ofEntries(
            Map.entry("model", "domain"), Map.entry("error", "domain"), Map.entry("repository", "domain"),
            Map.entry("review", "domain"),
            Map.entry("contract", "contract"),
            Map.entry("command", "application"), Map.entry("result", "application"), Map.entry("port", "application"),
            Map.entry("entity", "persistence"), Map.entry("jpa", "persistence"),
            Map.entry("controller", "web"), Map.entry("request", "web"), Map.entry("response", "web"),
            Map.entry("validation", "web"),
            Map.entry("configuration", "configuration"));
    /** The layers outside {@code application}. */
    private static final String[] OUTSIDE = {"persistence", "web", "configuration"};

    static final Map<String, List<ArchRule>> BY_ID = Map.ofEntries(
            Map.entry("ARC-1", dependenciesPointInward()),
            Map.entry("ARC-2", domainWithoutFrameworks()),
            Map.entry("ARC-3", modulesUseOnlyContracts()),
            Map.entry("ARC-4", controllersWithoutRepositories()),
            Map.entry("ARC-5", transactionsInApplication()),
            Map.entry("ARC-6", timeFromClock()),
            Map.entry("ARC-7", noFloatingPoint()),
            Map.entry("ARC-8", constructorInjection()),
            Map.entry("ARC-11", databaseOnlyInPersistence()),
            Map.entry("ARC-13", writesOnlyThroughSave()),
            Map.entry("ARC-14", immutableCollections()));

    private ArchitectureRules() {}

    private static List<ArchRule> dependenciesPointInward() {
        String[] notDomain = {"application", "persistence", "web", "configuration"};
        return List.of(
                noClasses().that(inLayer("domain")).should().dependOnClassesThat(inLayer(notDomain)),
                noClasses().that(inLayer("application")).should().dependOnClassesThat(inLayer(OUTSIDE)),
                noClasses().that(inLayer("contract")).should().dependOnClassesThat(inLayer(notDomain)),
                classes().that(describe("are in a module", c -> isModule(c) && !c.getSimpleName().equals("package-info")))
                        .should(be("in a folder of a layer", describe("in a folder of a layer", c -> !layerOf(c).isEmpty()))));
    }

    private static List<ArchRule> domainWithoutFrameworks() {
        return List.of(noClasses().that(inLayer("domain")).should().dependOnClassesThat(resideInAnyPackage(
                "org.springframework..", "jakarta..", "javax.persistence..", "org.hibernate..",
                "com.fasterxml.jackson..", "tools.jackson..")));
    }

    private static List<ArchRule> modulesUseOnlyContracts() {
        return List.of(
                classes().that().resideInAPackage(ROOT + "..").should(useOtherModulesOnlyAsAllowed()),
                slices().matching(ROOT + ".(*)..").should().beFreeOfCycles());
    }

    private static List<ArchRule> controllersWithoutRepositories() {
        DescribedPredicate<JavaClass> web = describe("are controllers or web classes", c ->
                c.isMetaAnnotatedWith("org.springframework.stereotype.Controller")
                        || inLayer("web").test(c));
        DescribedPredicate<JavaClass> repository = describe("are repositories or persistence classes", c ->
                c.getSimpleName().endsWith("Repository") || c.isAssignableTo(SPRING_DATA_REPOSITORY)
                        || inPersistence().test(c));
        return List.of(noClasses().that(web).should().dependOnClassesThat(repository));
    }

    private static List<ArchRule> transactionsInApplication() {
        DescribedPredicate<CanBeAnnotated> transactional =
                metaAnnotatedWith("org.springframework.transaction.annotation.Transactional")
                        .or(metaAnnotatedWith("jakarta.transaction.Transactional"));
        return List.of(
                noClasses().that(not(inLayer("application"))).should().beAnnotatedWith(annotationThatIs(
                        "org.springframework.transaction.annotation.Transactional", "jakarta.transaction.Transactional")),
                noMethods().that().areDeclaredInClassesThat(not(inLayer("application")))
                        .should(be("transactional", transactional)));
    }

    private static List<ArchRule> timeFromClock() {
        DescribedPredicate<JavaAccess<?>> nowWithoutClock = describe("calls now() without a Clock", access ->
                access.getTarget().getName().equals("now")
                        && access.getTargetOwner().getPackageName().startsWith("java.time")
                        && access.getTarget() instanceof CodeUnitAccessTarget target
                        && target.getRawParameterTypes().stream().noneMatch(p -> p.isEquivalentTo(java.time.Clock.class)));
        DescribedPredicate<JavaAccess<?>> ownClock = describe("creates a system Clock", access ->
                access.getTargetOwner().isEquivalentTo(java.time.Clock.class)
                        && access.getTarget().getName().startsWith("system"));
        return List.of(
                noClasses().should().accessTargetWhere(nowWithoutClock),
                noClasses().that().resideOutsideOfPackage(ROOT + ".app..").should().accessTargetWhere(ownClock));
    }

    private static List<ArchRule> noFloatingPoint() {
        return List.of(classes().that(inLayer("domain", "application", "contract")).should(notUseFloatingPoint()));
    }

    private static List<ArchRule> constructorInjection() {
        String[] annotations = {
            "org.springframework.beans.factory.annotation.Autowired", "org.springframework.beans.factory.annotation.Value",
            "jakarta.inject.Inject", "jakarta.annotation.Resource", "jakarta.persistence.PersistenceContext"
        };
        DescribedPredicate<CanBeAnnotated> injected = describe("injected", member ->
                Arrays.stream(annotations).anyMatch(member::isMetaAnnotatedWith));
        return List.of(
                noFields().should(be("injected", injected)),
                noMethods().should(be("injected", injected)));
    }

    private static List<ArchRule> databaseOnlyInPersistence() {
        return List.of(noClasses().that(not(inPersistence())).should().dependOnClassesThat(resideInAnyPackage(
                "jakarta.persistence..", "org.hibernate..", "org.springframework.data..", "org.springframework.jdbc..",
                "org.springframework.orm..", "java.sql..", "javax.sql..", "org.postgresql..")));
    }

    private static List<ArchRule> writesOnlyThroughSave() {
        DescribedPredicate<JavaAccess<?>> writeOfRepository = describe("calls a write method of a repository", access ->
                isRepositoryPort(access.getTargetOwner()) && isWriteName(access.getTarget().getName()));
        DescribedPredicate<JavaMethod> otherWrite = describe("write with another name than save", m ->
                !m.getName().equals("save") && isWriteName(m.getName()));
        return List.of(
                noClasses().that(not(inLayer("application"))).should().accessTargetWhere(writeOfRepository),
                noMethods().that().areDeclaredInClassesThat(describe("are repositories", ArchitectureRules::isRepositoryPort))
                        .should(be("a write with another name than save", otherWrite)),
                classes().that(describe("write to the database", ArchitectureRules::writesToDatabase))
                        .should(implementSaveInPersistence()));
    }

    private static List<ArchRule> immutableCollections() {
        DescribedPredicate<JavaClass> givesItsState = describe("are records, in domain or contract, or implement a port", c ->
                !c.isInterface() && (c.isRecord() || inLayer("domain", "contract").test(c)
                        || c.getAllRawInterfaces().stream().anyMatch(inLayer("domain", "application", "contract"))));
        return List.of(
                classes().that(describe("are records", JavaClass::isRecord)).should(keepOnlyCopiesOfCollections()),
                classes().that(givesItsState).should(returnOnlyImmutableCollections()));
    }

    // Where a class is

    private static String[] segments(JavaClass c) {
        String name = c.getPackageName();
        return name.startsWith(ROOT + ".") ? name.substring(ROOT.length() + 1).split("\\.") : new String[0];
    }

    private static String moduleOf(JavaClass c) {
        String[] s = segments(c);
        return s.length == 0 ? "" : s[0];
    }

    private static boolean isModule(JavaClass c) {
        return !NOT_MODULES.contains(moduleOf(c));
    }

    /** Empty for a class that is in no module, or in a folder of no layer. */
    static String layerOf(JavaClass c) {
        String[] s = segments(c);
        if (!isModule(c) || s.length < 2) {
            return "";
        }
        // Only rating calculates without an aggregate. In the other modules a service is a use case.
        if (s[1].equals("service")) {
            return s[0].equals("rating") ? "domain" : "application";
        }
        return LAYER_OF_FOLDER.getOrDefault(s[1], "");
    }

    private static DescribedPredicate<JavaClass> inLayer(String... layers) {
        return describe("in " + String.join(" or ", layers) + " of a module", c -> List.of(layers).contains(layerOf(c)));
    }

    private static DescribedPredicate<JavaClass> inPersistence() {
        return inLayer("persistence");
    }

    // Conditions

    private static ArchCondition<JavaClass> useOtherModulesOnlyAsAllowed() {
        return new ArchCondition<>("use another module only through its contract, and never app") {
            @Override
            public void check(JavaClass origin, ConditionEvents events) {
                for (Dependency d : origin.getDirectDependenciesFromSelf()) {
                    JavaClass target = d.getTargetClass().getBaseComponentType();
                    String from = moduleOf(origin);
                    String to = moduleOf(target);
                    if (!target.getPackageName().startsWith(ROOT + ".") || from.equals(to)) {
                        continue;
                    }
                    boolean allowed = switch (from) {
                        case "shared" -> false;
                        // The composition root may implement application ports.
                        case "app" -> to.equals("shared") || Set.of("contract", "application").contains(layerOf(target));
                        default -> to.equals("shared") || layerOf(target).equals("contract");
                    };
                    if (!allowed) {
                        events.add(SimpleConditionEvent.violated(origin, d.getDescription()));
                    }
                }
            }
        };
    }

    private static ArchCondition<JavaClass> notUseFloatingPoint() {
        return new ArchCondition<>("not use double or float") {
            @Override
            public void check(JavaClass c, ConditionEvents events) {
                for (JavaField f : c.getFields()) {
                    report(c, f.getFullName(), Stream.of(f.getType()), events);
                }
                for (JavaCodeUnit u : c.getCodeUnits()) {
                    report(c, u.getFullName(), Stream.concat(Stream.of(u.getReturnType()), u.getParameterTypes().stream()), events);
                }
                c.getAccessesFromSelf().stream()
                        .filter(a -> a.getTarget() instanceof CodeUnitAccessTarget)
                        .filter(a -> !a.getTargetOwner().getPackageName().startsWith("java.util"))
                        .forEach(a -> {
                            var target = (CodeUnitAccessTarget) a.getTarget();
                            report(c, a.getDescription(), Stream.concat(Stream.of(a.getTargetOwner(), target.getRawReturnType()),
                                    target.getRawParameterTypes().stream()), events);
                        });
            }

            private void report(JavaClass c, String where, Stream<? extends JavaType> types, ConditionEvents events) {
                boolean floating = types.flatMap(t -> t.getAllInvolvedRawTypes().stream())
                        .map(t -> t.getBaseComponentType().getName())
                        .anyMatch(Set.of("double", "float", "java.lang.Double", "java.lang.Float")::contains);
                if (floating) {
                    events.add(SimpleConditionEvent.violated(c, where + " uses double or float"));
                }
            }
        };
    }

    private static ArchCondition<JavaClass> implementSaveInPersistence() {
        return new ArchCondition<>("be the persistence adapter behind a save method") {
            @Override
            public void check(JavaClass c, ConditionEvents events) {
                boolean hasSave = c.getMethods().stream().anyMatch(m -> m.getName().equals("save"));
                if (!hasSave || !inPersistence().test(c)) {
                    events.add(SimpleConditionEvent.violated(c, c.getName() + " writes to the database outside save"));
                }
            }
        };
    }

    private static ArchCondition<JavaClass> keepOnlyCopiesOfCollections() {
        return new ArchCondition<>("copy every collection they receive") {
            @Override
            public void check(JavaClass c, ConditionEvents events) {
                c.getFields().stream()
                        .filter(f -> isCollection(f.getRawType()) && !f.getModifiers().contains(JavaModifier.STATIC))
                        .filter(f -> !holdsImmutable(f))
                        .forEach(f -> events.add(SimpleConditionEvent.violated(c,
                                f.getFullName() + " keeps a collection without List.copyOf, Set.copyOf or Map.copyOf")));
            }
        };
    }

    private static ArchCondition<JavaClass> returnOnlyImmutableCollections() {
        return new ArchCondition<>("return only immutable collections") {
            @Override
            public void check(JavaClass c, ConditionEvents events) {
                c.getMethods().stream()
                        .filter(m -> isCollection(m.getRawReturnType()))
                        .filter(m -> Stream.of(JavaModifier.PRIVATE, JavaModifier.ABSTRACT, JavaModifier.SYNTHETIC)
                                .noneMatch(m.getModifiers()::contains))
                        .filter(m -> !returnsImmutable(m))
                        .forEach(m -> events.add(SimpleConditionEvent.violated(c,
                                m.getFullName() + " returns a collection that can be changed")));
            }
        };
    }

    private static <T extends CanBeAnnotated> ArchCondition<T> be(String text, DescribedPredicate<? super T> predicate) {
        return new ArchCondition<>("be " + text) {
            @Override
            public void check(T item, ConditionEvents events) {
                events.add(new SimpleConditionEvent(item, predicate.test(item), item + " is " + text));
            }
        };
    }

    private static DescribedPredicate<JavaAnnotation<?>> annotationThatIs(String... names) {
        return describe("is or contains " + String.join(" or ", names), a -> Arrays.stream(names)
                .anyMatch(n -> a.getRawType().getName().equals(n) || a.getRawType().isMetaAnnotatedWith(n)));
    }

    // Collections. Bytecode does not show which list is returned, so a method passes if it makes an immutable one.

    private static boolean isCollection(JavaClass type) {
        return type.isAssignableTo(Collection.class) || type.isAssignableTo(Map.class);
    }

    private static boolean returnsImmutable(JavaMethod method) {
        if (immutableCopies(method) > 0 || method.getAccessesFromSelf().stream().anyMatch(ArchitectureRules::asksTheProduct)) {
            return true;
        }
        List<JavaField> fields = method.getFieldAccesses().stream()
                .filter(a -> a.getAccessType() == AccessType.GET && isCollection(a.getTarget().getRawType()))
                .flatMap(a -> a.getTarget().resolveMember().stream())
                .toList();
        return !fields.isEmpty() && fields.stream().allMatch(ArchitectureRules::holdsImmutable);
    }

    /** Every place that sets the field makes one immutable collection for each collection that it sets. */
    private static boolean holdsImmutable(JavaField field) {
        return field.getAccessesToSelf().stream()
                .filter(a -> a.getAccessType() == AccessType.SET)
                .map(JavaAccess::getOrigin)
                .allMatch(origin -> {
                    long set = origin.getFieldAccesses().stream()
                            .filter(a -> a.getAccessType() == AccessType.SET && isCollection(a.getTarget().getRawType()))
                            .map(a -> a.getTarget().getFullName()).distinct().count();
                    boolean wraps = origin.getAccessesFromSelf().stream()
                            .anyMatch(a -> a.getTarget().getName().startsWith("unmodifiable"));
                    boolean createsMutable = origin.getConstructorCallsFromSelf().stream()
                            .anyMatch(a -> isCollection(a.getTargetOwner()));
                    return immutableCopies(origin) >= set && (wraps || !createsMutable);
                });
    }

    private static long immutableCopies(JavaCodeUnit unit) {
        return unit.getAccessesFromSelf().stream()
                .filter(a -> makesImmutable(a) || helper(unit, a).stream().anyMatch(h -> reachesImmutable(h, new HashSet<>())))
                .count();
    }

    private static boolean reachesImmutable(JavaCodeUnit unit, Set<JavaCodeUnit> seen) {
        return seen.add(unit) && unit.getAccessesFromSelf().stream()
                .anyMatch(a -> makesImmutable(a) || helper(unit, a).stream().anyMatch(h -> reachesImmutable(h, seen)));
    }

    /** The called method, if it is in the same class. */
    private static Optional<JavaCodeUnit> helper(JavaCodeUnit unit, JavaAccess<?> access) {
        return access.getTargetOwner().equals(unit.getOwner()) && access.getTarget() instanceof CodeUnitAccessTarget target
                ? target.resolveMember().map(JavaCodeUnit.class::cast) : Optional.empty();
    }

    private static boolean makesImmutable(JavaAccess<?> access) {
        String name = access.getTarget().getName();
        return switch (access.getTargetOwner().getName()) {
            case "java.util.List", "java.util.Set", "java.util.Map" -> Set.of("of", "copyOf", "ofEntries").contains(name);
            case "java.util.Collections" -> name.matches("(unmodifiable|empty|singleton).*");
            case "java.util.stream.Stream" -> name.equals("toList");
            case "java.util.stream.Collectors" -> name.startsWith("toUnmodifiable");
            default -> false;
        };
    }

    /** Another product class that this rule checks too. Never Spring Data or an entity: their lists can be changed. */
    private static boolean asksTheProduct(JavaAccess<?> access) {
        JavaClass owner = access.getTargetOwner();
        return owner.getPackageName().startsWith(ROOT) && !owner.equals(access.getOriginOwner())
                && (owner.isRecord() || inLayer("domain", "application", "contract").test(owner))
                && access.getTarget() instanceof CodeUnitAccessTarget target && isCollection(target.getRawReturnType());
    }

    // Writes

    private static boolean isWriteName(String name) {
        return name.matches("(save|insert|update|delete|remove|persist|merge|store)([A-Z].*)?");
    }

    private static boolean isRepositoryPort(JavaClass c) {
        return Set.of("domain", "application").contains(layerOf(c)) && c.isInterface() && c.getSimpleName().endsWith("Repository");
    }

    private static boolean writesToDatabase(JavaClass c) {
        return c.getAccessesFromSelf().stream().anyMatch(a -> isDatabaseWrite(a.getTargetOwner(), a.getTarget()));
    }

    private static boolean isDatabaseWrite(JavaClass owner, AccessTarget target) {
        String name = target.getName();
        if (owner.isAssignableTo(SPRING_DATA_REPOSITORY)) {
            return isWriteName(name) || target.isMetaAnnotatedWith("org.springframework.data.jpa.repository.Modifying");
        }
        if (owner.isAssignableTo("jakarta.persistence.EntityManager")) {
            return isWriteName(name);
        }
        return name.equals("executeUpdate")
                || owner.getPackageName().startsWith("org.springframework.jdbc")
                        && Set.of("update", "batchUpdate", "execute").contains(name);
    }
}
