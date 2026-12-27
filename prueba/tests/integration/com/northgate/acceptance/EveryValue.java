package com.northgate.acceptance;

import static org.assertj.core.api.Assertions.assertThat;

import java.lang.reflect.Field;
import java.lang.reflect.InaccessibleObjectException;
import java.lang.reflect.Modifier;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Collection;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;

/**
 * Checks examples of an aggregate that a test saves and reads again. It reads their fields and the ones of their parts, so an example
 * without a value for a field, also one that is added later, is found: a mapper that forgets that field would give the same.
 */
public final class EveryValue {

    /** Where each value is, such as {@code Policy.versions[1].premium.annualPremium.amount}. */
    private final Map<String, Object> values = new TreeMap<>();
    private final List<String> problems = new ArrayList<>();

    private EveryValue() {}

    /**
     * Each example has every value, and no two of one type are equal in it. A boolean has only two values, so each one is true in one
     * example and false in another, and no two of the same object are always equal: a mapper could take one for the other.
     */
    public static void isSetIn(Object... examples) {
        assertThat(problemsOf(examples)).as("the examples cannot show that every field is stored").isEmpty();
    }

    static List<String> problemsOf(Object... examples) {
        List<String> problems = new ArrayList<>();
        Map<String, List<Boolean>> booleans = new TreeMap<>();
        for (Object example : examples) {
            var found = new EveryValue();
            found.read(example.getClass().getSimpleName(), example);
            found.findEqualValues();
            problems.addAll(found.problems);
            found.addBooleans(booleans);
        }
        booleans.forEach((field, seen) -> {
            if (Set.copyOf(seen).size() < 2) {
                problems.add(field + " is always " + seen.getFirst());
            }
        });
        booleans.forEach((field, seen) -> booleans.forEach((other, seenThere) -> {
            boolean sameObject = field.substring(0, field.lastIndexOf('.')).equals(other.substring(0, other.lastIndexOf('.')));
            if (field.compareTo(other) < 0 && sameObject && seen.equals(seenThere)) {
                problems.add(field + " and " + other + " are always equal");
            }
        }));
        return problems;
    }

    private void read(String place, Object value) {
        switch (value) {
            case null -> problems.add(place + " is null");
            case Collection<?> items -> {
                if (items.isEmpty()) {
                    problems.add(place + " is empty");
                }
                int index = 0;
                for (Object item : items) {
                    read(place + "[" + index++ + "]", item);
                }
            }
            case Object part when part.getClass().getName().startsWith("com.northgate.") && !(part instanceof Enum) -> {
                for (Field field : part.getClass().getDeclaredFields()) {
                    if (!Modifier.isStatic(field.getModifiers()) && !field.isSynthetic()) {
                        read(place + "." + field.getName(), valueOf(field, part));
                    }
                }
            }
            default -> values.put(place, value);
        }
    }

    private static Object valueOf(Field field, Object owner) {
        try {
            field.setAccessible(true);
            return field.get(owner);
        } catch (IllegalAccessException | InaccessibleObjectException e) {
            throw new AssertionError("cannot read " + field, e);
        }
    }

    private void findEqualValues() {
        Map<List<Object>, Set<String>> places = new HashMap<>();
        values.forEach((place, value) -> {
            if (!(value instanceof Boolean)) {
                // 1.1 and 1.10 are one number.
                Object same = value instanceof BigDecimal number ? number.stripTrailingZeros() : value;
                places.computeIfAbsent(List.of(value.getClass(), same), key -> new TreeSet<>()).add(place);
            }
        });
        places.values().stream().filter(equal -> equal.size() > 1).map(equal -> String.join(" and ", equal) + " are equal")
                .sorted().forEach(problems::add);
    }

    /** By field and not by place: the items of a list are examples of the same field. */
    private void addBooleans(Map<String, List<Boolean>> booleans) {
        values.forEach((place, value) -> {
            if (value instanceof Boolean set) {
                booleans.computeIfAbsent(place.replaceAll("\\[\\d+]", "[]"), key -> new ArrayList<>()).add(set);
            }
        });
    }
}
