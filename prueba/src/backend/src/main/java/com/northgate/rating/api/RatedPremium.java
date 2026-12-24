package com.northgate.rating.api;

import com.northgate.shared.Money;

public record RatedPremium(Money annualPremium, AppliedRating applied) {
}
