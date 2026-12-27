package com.northgate.policy.infrastructure.persistence.entity;

import com.northgate.rating.api.BusinessType;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import org.hibernate.annotations.DynamicUpdate;

/** A row of {@code policy}. Only the mapper reads and writes its fields. */
@Entity
@Table(name = "policy")
// The user of the backend may update only some columns, and PostgreSQL rejects an update that names another one.
@DynamicUpdate
public class PolicyEntity {

    @Id
    UUID id;

    @Column(nullable = false, length = 20)
    String number;

    @Column(name = "quote_id", nullable = false)
    UUID quoteId;

    @Column(name = "business_name", nullable = false, length = 200)
    String businessName;

    @Enumerated(EnumType.STRING)
    @Column(name = "business_type", nullable = false, length = 20)
    BusinessType businessType;

    @Column(name = "term_start", nullable = false)
    LocalDate termStart;

    @Column(name = "term_end", nullable = false)
    LocalDate termEnd;

    @Column(name = "cancelled_from")
    LocalDate cancelledFrom;

    @Column(name = "created_at", nullable = false)
    Instant createdAt;

    @Version
    @Column(nullable = false)
    Long version;
}
