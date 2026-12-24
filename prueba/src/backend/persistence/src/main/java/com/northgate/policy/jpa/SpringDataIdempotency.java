package com.northgate.policy.jpa;

import com.northgate.policy.entity.IdempotencyEntity;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface SpringDataIdempotency extends JpaRepository<IdempotencyEntity, UUID> {

    Optional<IdempotencyEntity> findByAgentIdAndIdempotencyKey(String agentId, UUID idempotencyKey);
}
