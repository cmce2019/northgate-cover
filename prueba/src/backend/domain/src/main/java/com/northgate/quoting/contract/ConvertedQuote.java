package com.northgate.quoting.contract;

import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.Money;
import java.time.LocalDate;
import java.util.UUID;

/** What a policy takes from its quote. */
public record ConvertedQuote(
        UUID quoteId,
        String businessName,
        BusinessType businessType,
        Money insuredValue,
        LocalDate startDate,
        RatedPremium premium) {}
