package com.northgate.policy.domain.error;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.time.LocalDate;
import java.util.Map;

public final class ChangeBeforeLatest extends BusinessRuleViolation {

    public ChangeBeforeLatest(LocalDate latest) {
        super(
                "CHANGE_BEFORE_LATEST",
                ViolationKind.RULE,
                "The change cannot take effect before " + latest + ", the date of the latest change.",
                "effectiveDate",
                Map.of("latest", latest.toString()));
    }
}
