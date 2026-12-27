package com.northgate.quoting.review;

import com.northgate.quoting.model.ReviewReason;
import com.northgate.quoting.model.ReviewReasonCode;
import com.northgate.rating.contract.BusinessType;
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
