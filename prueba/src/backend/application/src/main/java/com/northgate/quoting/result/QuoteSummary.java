package com.northgate.quoting.result;

import com.northgate.quoting.model.Agent;
import com.northgate.quoting.model.QuoteStatus;
import com.northgate.rating.contract.BusinessType;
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
