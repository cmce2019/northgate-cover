package com.northgate.quoting.domain.review;

import com.northgate.quoting.domain.model.ReviewReason;
import com.northgate.rating.api.BusinessType;
import com.northgate.shared.Money;
import java.util.List;
import java.util.Optional;

/** Says why a quote needs a review. No reason: it needs none. */
public record ReviewRule(List<ReviewCondition> conditions) {

    public ReviewRule {
        conditions = List.copyOf(conditions);
    }

    /** In the order of the conditions. */
    public List<ReviewReason> reasons(BusinessType type, Money insuredValue) {
        return conditions.stream()
                .map(condition -> condition.check(type, insuredValue))
                .flatMap(Optional::stream)
                .toList();
    }
}
