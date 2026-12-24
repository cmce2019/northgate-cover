package com.northgate.policy.application.port;

import com.northgate.policy.domain.model.PolicyId;
import java.time.Instant;
import java.util.UUID;

/** Which request of an agent used a key, and the policy that it changed. */
public record IdempotencyRecord(
        String agentId, UUID key, String operation, String requestHash, PolicyId policyId, Instant createdAt) {}
