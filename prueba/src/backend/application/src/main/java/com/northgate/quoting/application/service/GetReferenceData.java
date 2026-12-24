package com.northgate.quoting.application.service;

import com.northgate.quoting.application.result.ReferenceData;
import com.northgate.quoting.domain.model.QuotingRules;
import com.northgate.rating.api.BusinessType;
import com.northgate.rating.api.RatingReference;
import java.time.ZoneId;
import java.util.Arrays;
import org.springframework.stereotype.Service;

@Service
public class GetReferenceData {

    private final RatingReference rating;
    private final QuotingRules rules;
    private final ZoneId zone;

    GetReferenceData(RatingReference rating, QuotingRules rules, ZoneId zone) {
        this.rating = rating;
        this.rules = rules;
        this.zone = zone;
    }

    /** The types keep the order in which they are declared. */
    public ReferenceData get() {
        var rates = rating.ratesPerThousand();
        var types = Arrays.stream(BusinessType.values())
                .map(type -> new ReferenceData.TypeRate(type, rates.get(type)))
                .toList();
        return new ReferenceData(types, rating.minInsuredValue(), rating.maxInsuredValue(), rules, zone);
    }
}
