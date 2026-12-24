package com.northgate.quoting.infrastructure.configuration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatIllegalStateException;

import com.northgate.quoting.domain.model.ReviewReason;
import com.northgate.quoting.domain.model.ReviewReasonCode;
import com.northgate.rating.api.BusinessType;
import com.northgate.shared.Money;
import java.util.List;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class ReviewPropertiesTest {

    @ParameterizedTest
    @CsvSource({"1000000.00, 500000.00", "0, 0"})
    void R07_AC7_builds_the_rule_with_high_value_first(String highValue, String highRisk) {
        var properties = new ReviewProperties(highValue, highRisk, List.of("RESTAURANT", "WORKSHOP"));

        assertThat(properties.toRule().reasons(BusinessType.WORKSHOP, Money.of("1500000.00")))
                .containsExactly(
                        new ReviewReason(ReviewReasonCode.HIGH_VALUE, Money.of(highValue)),
                        new ReviewReason(ReviewReasonCode.HIGH_RISK_BUSINESS, Money.of(highRisk)));
    }

    @ParameterizedTest
    @CsvSource(
            nullValues = "missing",
            value = {"missing", "''", "abc", "-0.001", "-1"})
    void R07_AC7_names_a_wrong_threshold(String value) {
        var types = List.of("OFFICE");

        assertThatIllegalStateException()
                .isThrownBy(() -> new ReviewProperties(value, "1", types).toRule())
                .withMessageContaining("northgate.review.high-value-threshold");
        assertThatIllegalStateException()
                .isThrownBy(() -> new ReviewProperties("1", value, types).toRule())
                .withMessageContaining("northgate.review.high-risk-threshold");
    }

    @ParameterizedTest
    @CsvSource(
            nullValues = "missing",
            value = {"missing", "''", "BAKERY", "office"})
    void R07_AC7_names_wrong_types(String type) {
        List<String> types = type == null ? null : type.isEmpty() ? List.of() : List.of("RESTAURANT", type);

        assertThatIllegalStateException()
                .isThrownBy(() -> new ReviewProperties("1", "1", types).toRule())
                .withMessageContaining("northgate.review.high-risk-types");
    }
}
