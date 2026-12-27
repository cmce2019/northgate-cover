package com.northgate.policy.application.command;

import java.time.LocalDate;
import java.util.UUID;

/** @param expectedRevision the revision of the policy that the agent saw */
public record CancelPolicyCommand(
        UUID policyId, LocalDate effectiveDate, String reason, UUID key, long expectedRevision) {}
