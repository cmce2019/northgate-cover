package com.northgate.quoting.infrastructure.persistence.repository;

import com.northgate.quoting.application.port.QuoteListQuery;
import com.northgate.quoting.application.result.QuotePage;
import com.northgate.quoting.application.result.QuoteSummary;
import com.northgate.quoting.domain.model.QuoteStatus;
import jakarta.persistence.EntityManager;
import jakarta.persistence.TypedQuery;
import java.time.LocalDate;
import java.util.List;
import org.springframework.stereotype.Repository;

@Repository
class JpaQuoteListQuery implements QuoteListQuery {

    private static final String SELECT = "select new " + QuoteListRow.class.getName()
            + "(q.id, q.businessName, q.businessType, q.insuredValue, q.annualPremium, q.startDate, q.validUntil,"
            + " q.createdById, q.createdByName, q.policyId, q.reviewStatus) from QuoteEntity q";

    private final EntityManager entities;

    JpaQuoteListQuery(EntityManager entities) {
        this.entities = entities;
    }

    @Override
    public QuotePage find(QuoteStatus status, LocalDate today, int page, int size) {
        String where = where(status);
        long total = withToday(
                        entities.createQuery("select count(q) from QuoteEntity q" + where, Long.class), where, today)
                .getSingleResult();
        long first = (long) page * size;
        // No query for a page after the last row: its offset may not even fit in an int.
        if (first >= total) {
            return new QuotePage(List.of(), page, size, total);
        }
        String newestFirst = " order by q.createdAt desc, q.id desc";
        List<QuoteSummary> items = withToday(
                        entities.createQuery(SELECT + where + newestFirst, QuoteListRow.class), where, today)
                .setFirstResult(Math.toIntExact(first))
                .setMaxResults(size)
                .getResultStream()
                .map(row -> row.toSummary(today))
                .toList();
        return new QuotePage(items, page, size, total);
    }

    private static <T> TypedQuery<T> withToday(TypedQuery<T> query, String where, LocalDate today) {
        if (where.contains(":today")) {
            query.setParameter("today", today);
        }
        return query;
    }

    /**
     * The quotes that {@link QuoteStatus#of} gives this status, as conditions on the stored columns. A test with a
     * database compares both.
     */
    private static String where(QuoteStatus status) {
        if (status == null) {
            return "";
        }
        String open = " where q.policyId is null and q.reviewStatus";
        String rejected = " com.northgate.quoting.domain.model.ReviewStatus.REJECTED";
        String pending = " com.northgate.quoting.domain.model.ReviewStatus.PENDING";
        return switch (status) {
            case ISSUED -> " where q.policyId is not null";
            case REJECTED -> open + " =" + rejected;
            case EXPIRED -> open + " <>" + rejected + " and q.validUntil < :today";
            case PENDING_REVIEW -> open + " =" + pending + " and q.validUntil >= :today";
            case READY -> open + " not in (" + pending + "," + rejected + ") and q.validUntil >= :today";
        };
    }
}
