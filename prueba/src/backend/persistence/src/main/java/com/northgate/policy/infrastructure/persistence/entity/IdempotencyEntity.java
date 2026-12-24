package com.northgate.policy.infrastructure.persistence.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;
import java.util.UUID;

/** A row of {@code idempotency_record}. */
@Entity
@Table(name = "idempotency_record")
public class IdempotencyEntity {

    @Id
    UUID id;

    @Column(name = "agent_id", nullable = false)
    String agentId;

    @Column(name = "idempotency_key", nullable = false)
    UUID idempotencyKey;

    @Column(nullable = false, length = 30)
    String operation;

    @Column(name = "request_hash", nullable = false, length = 64)
    String requestHash;

    @Column(name = "policy_id", nullable = false)
    UUID policyId;

    @Column(name = "created_at", nullable = false)
    Instant createdAt;
}
