package com.northgate.policy.entity;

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
    public UUID id;

    @Column(name = "policy_id", nullable = false)
    public UUID policyId;

    @Column(nullable = false)
    public int number;

    @Column(name = "insured_value", nullable = false, precision = 12, scale = 2)
    public BigDecimal insuredValue;

    @Column(name = "annual_premium", nullable = false, precision = 12, scale = 2)
    public BigDecimal annualPremium;

    @Column(name = "loading_threshold", nullable = false, precision = 12, scale = 2)
    public BigDecimal loadingThreshold;

    @Column(name = "minimum_premium", nullable = false, precision = 12, scale = 2)
    public BigDecimal minimumPremium;

    @Column(name = "rate_per_thousand", nullable = false)
    public BigDecimal ratePerThousand;

    @Column(name = "loading_factor", nullable = false)
    public BigDecimal loadingFactor;

    @Column(name = "loading_applied", nullable = false)
    public boolean loadingApplied;

    @Column(name = "minimum_applied", nullable = false)
    public boolean minimumApplied;

    @Column(name = "effective_from", nullable = false)
    public LocalDate effectiveFrom;

    @Column(nullable = false)
    public boolean reversed;
}
