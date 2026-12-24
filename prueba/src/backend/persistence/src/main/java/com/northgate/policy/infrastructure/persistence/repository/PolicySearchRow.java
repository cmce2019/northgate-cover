package com.northgate.policy.infrastructure.persistence.repository;

import com.northgate.policy.application.result.PolicySummary;
import com.northgate.policy.domain.model.PolicyId;
import com.northgate.policy.domain.model.PolicyNumber;
import com.northgate.policy.domain.model.PolicyStatus;
import com.northgate.rating.api.BusinessType;
import java.time.LocalDate;
import java.util.UUID;

/** The columns of {@code policy} that the search reads. */
record PolicySearchRow(
        UUID id,
        String number,
        String businessName,
        BusinessType businessType,
        LocalDate termStart,
        LocalDate termEnd,
        LocalDate cancelledFrom) {

    PolicySummary toSummary(LocalDate today) {
        return new PolicySummary(
                new PolicyId(id),
                new PolicyNumber(number),
                businessName,
                businessType,
                PolicyStatus.of(cancelledFrom, termEnd, today),
                termStart,
                termEnd);
    }
}
