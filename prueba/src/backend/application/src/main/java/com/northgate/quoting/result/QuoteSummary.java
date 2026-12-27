package com.northgate.quoting.application.result;

import com.northgate.quoting.domain.model.Agent;
import com.northgate.quoting.domain.model.QuoteStatus;
import com.northgate.rating.api.BusinessType;
import com.northgate.shared.Money;
import java.time.LocalDate;
import java.util.UUID;

/** A quote as a list shows it, with its status today. */
public record QuoteSummary(
        UUID id,
        String businessName,
        BusinessType businessType,
        Money insuredValue,
        Money annualPremium,
        LocalDate startDate,
        LocalDate validUntil,
        QuoteStatus status,
        Agent createdBy) {}
