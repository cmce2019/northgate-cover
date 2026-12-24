package com.northgate.quoting.infrastructure.persistence.entity;

import com.northgate.quoting.domain.model.ReviewStatus;
import com.northgate.rating.api.BusinessType;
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
import org.hibernate.annotations.DynamicUpdate;

/** A row of {@code quote}. Only the mapper reads and writes its fields. */
@Entity
@Table(name = "quote")
// The user of the backend may update only some columns, and PostgreSQL rejects an update that names another one.
@DynamicUpdate
public class QuoteEntity {

    @Id
    UUID id;

    @Column(name = "business_name", nullable = false, length = 200)
    String businessName;

    @Enumerated(EnumType.STRING)
    @Column(name = "business_type", nullable = false, length = 20)
    BusinessType businessType;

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

    @Column(name = "start_date", nullable = false)
    LocalDate startDate;

    @Column(name = "valid_until", nullable = false)
    LocalDate validUntil;

    @Column(name = "created_by_id", nullable = false)
    String createdById;

    @Column(name = "created_by_name", nullable = false)
    String createdByName;

    @Column(name = "created_at", nullable = false)
    Instant createdAt;

    @Enumerated(EnumType.STRING)
    @Column(name = "review_status", nullable = false, length = 20)
    ReviewStatus reviewStatus;

    @Column(name = "review_comment", length = 500)
    String reviewComment;

    @Column(name = "reviewed_by_id")
    String reviewedById;

    @Column(name = "reviewed_by_name")
    String reviewedByName;

    @Column(name = "reviewed_at")
    Instant reviewedAt;

    @Column(name = "policy_id")
    UUID policyId;

    @Column(name = "policy_number", length = 20)
    String policyNumber;

    /** A wrapper, so that Spring Data sees a new entity as new. */
    @Version
    @Column(nullable = false)
    Long version;
}
