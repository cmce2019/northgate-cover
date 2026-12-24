package com.northgate.policy.entity;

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
    public UUID id;

    @Column(name = "agent_id", nullable = false)
    public String agentId;

    @Column(name = "idempotency_key", nullable = false)
    public UUID idempotencyKey;

    @Column(nullable = false, length = 30)
    public String operation;

    @Column(name = "request_hash", nullable = false, length = 64)
    public String requestHash;

    @Column(name = "policy_id", nullable = false)
    public UUID policyId;

    @Column(name = "created_at", nullable = false)
    public Instant createdAt;
}
