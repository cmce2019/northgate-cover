package com.northgate.policy.port;

import com.northgate.policy.error.IdempotencyKeyReused;
import com.northgate.policy.model.PolicyId;
import java.time.Instant;
import java.util.UUID;

/** Which request of an agent used a key, and the policy that it changed. */
public record IdempotencyRecord(
        String agentId, UUID key, String operation, String requestHash, PolicyId policyId, Instant createdAt) {

    /** A key belongs to one request: the same key with other values is a mistake of the caller. */
    public void requireSame(String hash) {
        if (!requestHash.equals(hash)) {
            throw new IdempotencyKeyReused();
        }
    }
}
