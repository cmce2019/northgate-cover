package com.northgate.policy.infrastructure.persistence.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.UUID;
import org.hibernate.annotations.DynamicUpdate;

/** A row of {@code policy_version}. Only the mapper reads and writes its fields. */
@Entity
// An update names only the changed column: the user of the backend may write no other one (S16).
@DynamicUpdate
@Table(name = "policy_version")
public class PolicyVersionEntity {

    @Id
    UUID id;

    @Column(name = "policy_id", nullable = false)
    UUID policyId;

    @Column(nullable = false)
    int number;

    @Column(name = "insured_value", nullable = false, precision = 12, scale = 2)
    BigDecimal insuredValue;

    @Column(name = "annual_premium", nullable = false, precision = 12, scale = 2)
    BigDecimal annualPremium;

    @Column(name = "loading_threshold", nullable = false, precision = 12, scale = 2)
    BigDecimal loadingThreshold;

    @Column(name = "minimum_premium", nullable = false, precision = 12, scale = 2)
    BigDecimal minimumPremium;

    @Column(name = "rate_per_thousand", nullable = false)
    BigDecimal ratePerThousand;

    @Column(name = "loading_factor", nullable = false)
    BigDecimal loadingFactor;

    @Column(name = "loading_applied", nullable = false)
    boolean loadingApplied;

    @Column(name = "minimum_applied", nullable = false)
    boolean minimumApplied;

    @Column(name = "effective_from", nullable = false)
    LocalDate effectiveFrom;

    @Column(nullable = false)
    boolean reversed;
}
