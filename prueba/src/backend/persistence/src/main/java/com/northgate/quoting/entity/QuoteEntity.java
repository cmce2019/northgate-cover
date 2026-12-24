package com.northgate.quoting.entity;

import com.northgate.quoting.model.ReviewStatus;
import com.northgate.rating.contract.BusinessType;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;

/** A row of {@code quote}. Only the mapper reads and writes its fields. */
@Entity
@Table(name = "quote")
public class QuoteEntity {

    @Id
    public UUID id;

    @Column(name = "business_name", nullable = false, length = 200)
    public String businessName;

    @Enumerated(EnumType.STRING)
    @Column(name = "business_type", nullable = false, length = 20)
    public BusinessType businessType;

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

    @Column(name = "start_date", nullable = false)
    public LocalDate startDate;

    @Column(name = "valid_until", nullable = false)
    public LocalDate validUntil;

    @Column(name = "created_by_id", nullable = false)
    public String createdById;

    @Column(name = "created_by_name", nullable = false)
    public String createdByName;

    @Column(name = "created_at", nullable = false)
    public Instant createdAt;

    @Enumerated(EnumType.STRING)
    @Column(name = "review_status", nullable = false, length = 20)
    public ReviewStatus reviewStatus;

    @Column(name = "review_comment", length = 500)
    public String reviewComment;

    @Column(name = "reviewed_by_id")
    public String reviewedById;

    @Column(name = "reviewed_by_name")
    public String reviewedByName;

    @Column(name = "reviewed_at")
    public Instant reviewedAt;

    @Column(name = "policy_id")
    public UUID policyId;

    @Column(name = "policy_number", length = 20)
    public String policyNumber;

    /** A wrapper, so that Spring Data sees a new entity as new. */
    @Version
    @Column(nullable = false)
    public Long version;
}
