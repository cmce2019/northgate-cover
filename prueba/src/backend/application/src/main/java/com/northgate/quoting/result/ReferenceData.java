package com.northgate.quoting.application.result;

import com.northgate.quoting.domain.model.QuotingRules;
import com.northgate.rating.api.BusinessType;
import com.northgate.shared.Money;
import java.math.BigDecimal;
import java.time.ZoneId;
import java.util.List;

/** What the forms need to know. */
public record ReferenceData(
        List<TypeRate> businessTypes,
        Money minInsuredValue,
        Money maxInsuredValue,
        QuotingRules rules,
        ZoneId businessTimeZone) {

    public ReferenceData {
        businessTypes = List.copyOf(businessTypes);
    }

    public record TypeRate(BusinessType type, BigDecimal ratePerThousand) {}
}
