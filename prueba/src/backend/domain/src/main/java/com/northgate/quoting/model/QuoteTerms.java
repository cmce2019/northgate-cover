package com.northgate.quoting.model;

import com.northgate.rating.contract.BusinessType;
import com.northgate.shared.Money;
import java.time.LocalDate;
import java.util.Objects;

/** What the agent asks a quote for. */
public record QuoteTerms(String businessName, BusinessType businessType, Money insuredValue, LocalDate startDate) {

    public QuoteTerms {
        Objects.requireNonNull(businessName, "businessName");
        Objects.requireNonNull(businessType, "businessType");
        Objects.requireNonNull(insuredValue, "insuredValue");
        Objects.requireNonNull(startDate, "startDate");
    }
}
