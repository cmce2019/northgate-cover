package com.northgate.policy.model;

import com.northgate.shared.Agent;
import com.northgate.shared.Money;
import java.time.Instant;
import java.time.LocalDate;

/** A change of the premium. It is never changed or removed. */
public record PremiumMovement(
        MovementId id,
        MovementType type,
        LocalDate effectiveDate,
        Money amount,
        String reason,
        Agent recordedBy,
        Instant recordedAt) {}
