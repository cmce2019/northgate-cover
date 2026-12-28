package com.northgate.policy.jpa;

import com.northgate.policy.model.PolicyStatus;
import com.northgate.policy.port.PolicySearchQuery;
import com.northgate.policy.port.PolicySort;
import com.northgate.policy.port.SortDirection;
import com.northgate.policy.result.PolicyPage;
import com.northgate.policy.result.PolicySummary;
import jakarta.persistence.EntityManager;
import jakarta.persistence.TypedQuery;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.springframework.stereotype.Repository;

/** The text of a query is made only of fixed parts. Every value is a parameter. */
@Repository
class JpaPolicySearchQuery implements PolicySearchQuery {

    private static final String SELECT = "select new " + PolicySearchRow.class.getName()
            + "(p.id, p.number, p.businessName, p.businessType, p.termStart, p.termEnd, p.cancelledFrom)"
            + " from PolicyEntity p";

    private final EntityManager entities;

    JpaPolicySearchQuery(EntityManager entities) {
        this.entities = entities;
    }

    @Override
    public PolicyPage find(
            String text,
            PolicyStatus status,
            PolicySort sort,
            SortDirection direction,
            LocalDate today,
            int page,
            int size) {
        var conditions = new ArrayList<String>();
        var values = new HashMap<String, Object>();
        if (text != null) {
            conditions.add("(p.businessName ilike :text escape '!' or p.number ilike :text escape '!')");
            values.put("text", containing(text));
        }
        if (status != null) {
            conditions.add(condition(status));
            if (status != PolicyStatus.CANCELLED) {
                values.put("today", today);
            }
        }
        String where = conditions.isEmpty() ? "" : " where " + String.join(" and ", conditions);

        long total = with(entities.createQuery("select count(p) from PolicyEntity p" + where, Long.class), values)
                .getSingleResult();
        long first = (long) page * size;
        // No query for a page after the last row: its offset may not even fit in an int.
        if (first >= total) {
            return new PolicyPage(List.of(), page, size, total);
        }
        List<PolicySummary> items = with(
                        entities.createQuery(SELECT + where + orderBy(sort, direction), PolicySearchRow.class), values)
                .setFirstResult(Math.toIntExact(first))
                .setMaxResults(size)
                .getResultList()
                .stream()
                .map(row -> row.toSummary(today))
                .toList();
        return new PolicyPage(items, page, size, total);
    }

    /**
     * One fixed text for each order, so that nothing of a request becomes part of a query. The ID goes in the direction
     * of the column: one index of the two then serves both directions. A number is never equal, so it needs no ID.
     */
    private static String orderBy(PolicySort sort, SortDirection direction) {
        if (sort == null) {
            return " order by p.createdAt desc, p.id desc";
        }
        return switch (sort) {
            case NUMBER -> either(direction, " order by p.number asc", " order by p.number desc");
            case BUSINESS_NAME ->
                either(
                        direction,
                        " order by lower(p.businessName) asc, p.id asc",
                        " order by lower(p.businessName) desc, p.id desc");
            case TERM_START ->
                either(direction, " order by p.termStart asc, p.id asc", " order by p.termStart desc, p.id desc");
            case TERM_END ->
                either(direction, " order by p.termEnd asc, p.id asc", " order by p.termEnd desc, p.id desc");
        };
    }

    private static String either(SortDirection direction, String ascending, String descending) {
        return direction == SortDirection.ASC ? ascending : descending;
    }

    private static <T> TypedQuery<T> with(TypedQuery<T> query, Map<String, Object> values) {
        values.forEach(query::setParameter);
        return query;
    }

    /** A pattern for the text as it is: {@code !} takes the meaning away from the characters that have one. */
    private static String containing(String text) {
        return "%" + text.replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%";
    }

    /**
     * The policies that {@link PolicyStatus#of} gives this status, as conditions on the stored columns. A test with a
     * database compares both.
     */
    private static String condition(PolicyStatus status) {
        return switch (status) {
            case CANCELLED -> "p.cancelledFrom is not null";
            case ACTIVE -> "p.cancelledFrom is null and p.termEnd >= :today";
            case EXPIRED -> "p.cancelledFrom is null and p.termEnd < :today";
        };
    }
}
