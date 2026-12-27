package com.northgate.policy.result;

import com.northgate.policy.model.PolicyId;
import com.northgate.policy.model.PolicyNumber;
import com.northgate.policy.model.PolicyStatus;
import com.northgate.rating.contract.BusinessType;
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
