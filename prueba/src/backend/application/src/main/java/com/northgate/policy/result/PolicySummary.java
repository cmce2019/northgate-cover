package com.northgate.policy.application.result;

import com.northgate.policy.domain.model.PolicyId;
import com.northgate.policy.domain.model.PolicyNumber;
import com.northgate.policy.domain.model.PolicyStatus;
import com.northgate.rating.api.BusinessType;
import java.time.LocalDate;

/** A policy as the search shows it, with its status today. */
public record PolicySummary(
        PolicyId id,
        PolicyNumber number,
        String businessName,
        BusinessType businessType,
        PolicyStatus status,
        LocalDate termStart,
        LocalDate termEnd) {}
