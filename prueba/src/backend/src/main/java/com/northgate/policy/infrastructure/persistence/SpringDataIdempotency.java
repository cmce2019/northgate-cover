package com.northgate.policy.infrastructure.persistence;

import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface SpringDataIdempotency extends JpaRepository<IdempotencyEntity, UUID> {

    Optional<IdempotencyEntity> findByAgentIdAndIdempotencyKey(String agentId, UUID idempotencyKey);
}
