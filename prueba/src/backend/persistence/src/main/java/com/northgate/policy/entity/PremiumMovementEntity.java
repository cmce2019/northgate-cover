package com.northgate.policy.infrastructure.persistence.entity;

import com.northgate.policy.domain.model.MovementType;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

/** A row of {@code premium_movement}. Only the mapper reads and writes its fields. */
@Entity
@Table(name = "premium_movement")
public class PremiumMovementEntity {

    @Id
    UUID id;

    @Column(name = "policy_id", nullable = false)
    UUID policyId;

    @Column(nullable = false)
    int number;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 20)
    MovementType type;

    @Column(name = "effective_date", nullable = false)
    LocalDate effectiveDate;

    @Column(nullable = false, precision = 12, scale = 2)
    BigDecimal amount;

    @Column(nullable = false, length = 1000)
    String reason;

    @Column(name = "recorded_by_id", nullable = false)
    String recordedById;

    @Column(name = "recorded_by_name", nullable = false)
    String recordedByName;

    @Column(name = "recorded_at", nullable = false)
    Instant recordedAt;
}
