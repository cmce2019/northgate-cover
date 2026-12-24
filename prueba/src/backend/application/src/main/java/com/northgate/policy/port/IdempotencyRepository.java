package com.northgate.policy.port;

import java.util.Optional;
import java.util.UUID;

public interface IdempotencyRepository {

    Optional<IdempotencyRecord> find(String agentId, UUID key);

    /** Fails if the agent already used the key. */
    void save(IdempotencyRecord record);
}
