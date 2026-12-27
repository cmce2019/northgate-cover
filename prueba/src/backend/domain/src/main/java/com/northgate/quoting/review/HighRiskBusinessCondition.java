package com.northgate.quoting.domain.review;

import com.northgate.quoting.domain.model.ReviewReason;
import com.northgate.quoting.domain.model.ReviewReasonCode;
import com.northgate.rating.api.BusinessType;
import com.northgate.shared.Money;
import java.util.Objects;
import java.util.Optional;
import java.util.Set;

/** A business of a high-risk type insured above the threshold. */
public record HighRiskBusinessCondition(Money threshold, Set<BusinessType> types) implements ReviewCondition {

    public HighRiskBusinessCondition {
        Objects.requireNonNull(threshold, "threshold");
        types = Set.copyOf(types);
    }

    @Override
    public Optional<ReviewReason> check(BusinessType type, Money insuredValue) {
        return types.contains(type) && insuredValue.compareTo(threshold) > 0
                ? Optional.of(new ReviewReason(ReviewReasonCode.HIGH_RISK_BUSINESS, threshold))
                : Optional.empty();
    }
}
