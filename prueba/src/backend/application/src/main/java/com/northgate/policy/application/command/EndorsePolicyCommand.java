package com.northgate.policy.application.command;

import com.northgate.shared.Money;
import java.time.LocalDate;
import java.util.UUID;

/** @param expectedRevision the revision of the policy that the agent saw */
public record EndorsePolicyCommand(
        UUID policyId, Money insuredValue, LocalDate effectiveDate, String reason, UUID key, long expectedRevision) {}
