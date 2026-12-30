package com.northgate.quoting.review;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.quoting.model.ReviewReason;
import com.northgate.quoting.model.ReviewReasonCode;
import com.northgate.rating.contract.BusinessType;
import com.northgate.shared.Money;
import java.util.Set;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class ReviewRuleTest {
    private static final Money HIGH_VALUE = Money.of("1000000.00");
    private static final Money HIGH_RISK = Money.of("500000.00");
    private static final Set<BusinessType> RISKY = Set.of(BusinessType.RESTAURANT, BusinessType.WORKSHOP);

    @ParameterizedTest
    @CsvSource({"999999.99, false", "1000000.00, false", "1000000.01, true"})
    void R07_AC1_a_value_is_high_only_above_its_threshold(String value, boolean high) {
        var reason = new ReviewReason(ReviewReasonCode.HIGH_VALUE, HIGH_VALUE);

        assertThat(new HighValueCondition(HIGH_VALUE).check(BusinessType.OFFICE, Money.of(value)))
                .isEqualTo(high ? java.util.Optional.of(reason) : java.util.Optional.empty());
    }

    @ParameterizedTest
    @CsvSource({
        "RESTAURANT, 499999.99, false",
        "RESTAURANT, 500000.00, false",
        "RESTAURANT, 500000.01, true",
        "WORKSHOP, 500000.01, true",
        "OFFICE, 2000000.00, false",
        "RETAIL_SHOP, 2000000.00, false"
    })
    void R07_AC1_a_risky_business_needs_a_review_only_above_its_threshold(
            BusinessType type, String value, boolean risky) {
        var reason = new ReviewReason(ReviewReasonCode.HIGH_RISK_BUSINESS, HIGH_RISK);

        assertThat(new HighRiskBusinessCondition(HIGH_RISK, RISKY).check(type, Money.of(value)))
                .isEqualTo(risky ? java.util.Optional.of(reason) : java.util.Optional.empty());
    }
}
