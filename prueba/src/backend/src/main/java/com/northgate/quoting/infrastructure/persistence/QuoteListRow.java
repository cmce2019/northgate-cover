package com.northgate.quoting.infrastructure.persistence;

import com.northgate.quoting.application.QuoteSummary;
import com.northgate.quoting.domain.Agent;
import com.northgate.quoting.domain.QuoteStatus;
import com.northgate.quoting.domain.ReviewStatus;
import com.northgate.rating.api.BusinessType;
import com.northgate.shared.Money;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;

/** The columns of {@code quote} that a list reads. */
record QuoteListRow(
        UUID id,
        String businessName,
        BusinessType businessType,
        BigDecimal insuredValue,
        BigDecimal annualPremium,
        LocalDate startDate,
        LocalDate validUntil,
        String createdById,
        String createdByName,
        UUID policyId,
        ReviewStatus reviewStatus) {

    QuoteSummary toSummary(LocalDate today) {
        return new QuoteSummary(
                id,
                businessName,
                businessType,
                new Money(insuredValue),
                new Money(annualPremium),
                startDate,
                validUntil,
                QuoteStatus.of(policyId != null, reviewStatus, validUntil, today),
                new Agent(createdById, createdByName));
    }
}
