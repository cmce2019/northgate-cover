package com.northgate.rating.contract;

import com.northgate.shared.Money;

public record RatedPremium(Money annualPremium, AppliedRating applied) {
}
