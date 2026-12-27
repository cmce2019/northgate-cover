package com.northgate.quoting.domain.model;

import com.northgate.rating.api.BusinessType;
import com.northgate.shared.Money;
import java.time.LocalDate;
import java.util.Objects;

/** What the agent asks a quote for. */
public record QuoteRequest(String businessName, BusinessType businessType, Money insuredValue, LocalDate startDate) {

    public QuoteRequest {
        Objects.requireNonNull(businessName, "businessName");
        Objects.requireNonNull(businessType, "businessType");
        Objects.requireNonNull(insuredValue, "insuredValue");
        Objects.requireNonNull(startDate, "startDate");
    }
}
