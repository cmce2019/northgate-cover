package com.northgate.quoting.domain;

import com.northgate.rating.api.BusinessType;
import com.northgate.shared.Money;
import java.util.Optional;

/** One condition of the review rule. It gives its reason when the quote meets it. */
public interface ReviewCondition {

    Optional<ReviewReason> check(BusinessType type, Money insuredValue);
}
