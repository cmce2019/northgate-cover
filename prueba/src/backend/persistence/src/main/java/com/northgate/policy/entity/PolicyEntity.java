package com.northgate.policy.entity;

import com.northgate.rating.contract.BusinessType;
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

/** A row of {@code policy}. Only the mapper reads and writes its fields. */
@Entity
@Table(name = "policy")
public class PolicyEntity {

    @Id
    public UUID id;

    @Column(nullable = false, length = 20)
    public String number;

    @Column(name = "quote_id", nullable = false)
    public UUID quoteId;

    @Column(name = "business_name", nullable = false, length = 200)
    public String businessName;

    @Enumerated(EnumType.STRING)
    @Column(name = "business_type", nullable = false, length = 20)
    public BusinessType businessType;

    @Column(name = "term_start", nullable = false)
    public LocalDate termStart;

    @Column(name = "term_end", nullable = false)
    public LocalDate termEnd;

    @Column(name = "cancelled_from")
    public LocalDate cancelledFrom;

    @Column(name = "created_at", nullable = false)
    public Instant createdAt;

    @Version
    @Column(nullable = false)
    public Long version;
}
