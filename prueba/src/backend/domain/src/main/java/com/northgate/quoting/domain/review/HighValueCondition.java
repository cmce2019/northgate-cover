package com.northgate.quoting.domain.review;

import com.northgate.quoting.domain.model.ReviewReason;
import com.northgate.quoting.domain.model.ReviewReasonCode;
import com.northgate.rating.api.BusinessType;
import com.northgate.shared.Money;
import java.util.Objects;
import java.util.Optional;

/** Any business insured above the threshold. */
public record HighValueCondition(Money threshold) implements ReviewCondition {

    public HighValueCondition {
        Objects.requireNonNull(threshold, "threshold");
    }

    @Override
    public Optional<ReviewReason> check(BusinessType type, Money insuredValue) {
        return insuredValue.compareTo(threshold) > 0
                ? Optional.of(new ReviewReason(ReviewReasonCode.HIGH_VALUE, threshold))
                : Optional.empty();
    }
}
