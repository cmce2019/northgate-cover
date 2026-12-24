package com.northgate.quoting.infrastructure.configuration;

import com.northgate.quoting.domain.review.HighRiskBusinessCondition;
import com.northgate.quoting.domain.review.HighValueCondition;
import com.northgate.quoting.domain.review.ReviewRule;
import com.northgate.rating.api.BusinessType;
import com.northgate.shared.Money;
import java.math.BigDecimal;
import java.util.EnumSet;
import java.util.List;
import java.util.Set;
import org.springframework.boot.context.properties.ConfigurationProperties;

/** The values as text, so that a wrong one is reported with the name of its property. */
@ConfigurationProperties(ReviewProperties.PREFIX)
record ReviewProperties(String highValueThreshold, String highRiskThreshold, List<String> highRiskTypes) {

    static final String PREFIX = "northgate.review";

    ReviewProperties {
        highRiskTypes = highRiskTypes == null ? List.of() : List.copyOf(highRiskTypes);
    }

    ReviewRule toRule() {
        return new ReviewRule(List.of(
                new HighValueCondition(threshold("high-value-threshold", highValueThreshold)),
                new HighRiskBusinessCondition(threshold("high-risk-threshold", highRiskThreshold), types())));
    }

    private static Money threshold(String property, String value) {
        String message = PREFIX + "." + property + " must be a number of at least 0, but is "
                + (value == null ? "missing" : "\"" + value + "\"");
        if (value == null) {
            throw new IllegalStateException(message);
        }
        try {
            var number = new BigDecimal(value);
            if (number.signum() < 0) {
                throw new IllegalStateException(message);
            }
            return new Money(number);
        } catch (NumberFormatException e) {
            throw new IllegalStateException(message, e);
        }
    }

    /** An empty list is rejected: it would turn the condition off, and it could be a mistake. */
    private Set<BusinessType> types() {
        String message = PREFIX + ".high-risk-types must list business types of " + List.of(BusinessType.values())
                + ", but is " + highRiskTypes;
        if (highRiskTypes.isEmpty()) {
            throw new IllegalStateException(message);
        }
        var types = EnumSet.noneOf(BusinessType.class);
        for (String type : highRiskTypes) {
            try {
                types.add(BusinessType.valueOf(type));
            } catch (IllegalArgumentException e) {
                throw new IllegalStateException(message, e);
            }
        }
        return types;
    }
}
