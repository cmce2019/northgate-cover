package com.northgate.rating.contract;

import com.northgate.shared.Money;
import java.math.BigDecimal;
import java.util.Map;

/** The rating values that clients may show. */
public interface RatingReference {

    /** Cannot be changed. */
    Map<BusinessType, BigDecimal> ratesPerThousand();

    Money minInsuredValue();

    Money maxInsuredValue();
}
