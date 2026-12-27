package com.northgate.quoting.domain.review;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.northgate.quoting.domain.model.ReviewReason;
import com.northgate.quoting.domain.model.ReviewReasonCode;
import com.northgate.rating.api.BusinessType;
import com.northgate.shared.Money;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class ReviewRuleTest {

    private static final Money HIGH_VALUE = Money.of("1000000.00");
    private static final Money HIGH_RISK = Money.of("500000.00");
    private static final Set<BusinessType> RISKY = Set.of(BusinessType.RESTAURANT, BusinessType.WORKSHOP);

    private final ReviewRule rule = new ReviewRule(
            List.of(new HighValueCondition(HIGH_VALUE), new HighRiskBusinessCondition(HIGH_RISK, RISKY)));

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

    @Test
    void R07_AC1_collects_every_reason_in_the_order_of_its_conditions() {
        assertThat(rule.reasons(BusinessType.WORKSHOP, Money.of("1500000.00")))
                .containsExactly(
                        new ReviewReason(ReviewReasonCode.HIGH_VALUE, HIGH_VALUE),
                        new ReviewReason(ReviewReasonCode.HIGH_RISK_BUSINESS, HIGH_RISK));
        assertThat(rule.reasons(BusinessType.OFFICE, Money.of("10000.00"))).isEmpty();
    }

    @Test
    void R07_AC1_the_rule_and_its_reasons_cannot_be_changed() {
        var conditions = new ArrayList<ReviewCondition>();
        var types = new HashSet<>(RISKY);
        var copied = new ReviewRule(conditions);
        var risk = new HighRiskBusinessCondition(HIGH_RISK, types);
        conditions.add(new HighValueCondition(HIGH_VALUE));
        types.add(BusinessType.OFFICE);

        assertThat(copied.conditions()).isEmpty();
        assertThat(risk.types()).isEqualTo(RISKY);
        assertThatThrownBy(() -> rule.conditions().clear()).isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(() -> risk.types().clear()).isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(() -> rule.reasons(BusinessType.WORKSHOP, Money.of("1500000.00"))
                        .clear())
                .isInstanceOf(UnsupportedOperationException.class);
    }
}
