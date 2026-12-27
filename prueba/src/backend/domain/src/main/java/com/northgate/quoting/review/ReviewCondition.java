package com.northgate.quoting.review;

import com.northgate.quoting.model.ReviewReason;
import com.northgate.rating.contract.BusinessType;
import com.northgate.shared.Money;
import java.util.Optional;

/** One condition of the review rule. It gives its reason when the quote meets it. */
public interface ReviewCondition {

    Optional<ReviewReason> check(BusinessType type, Money insuredValue);
}
