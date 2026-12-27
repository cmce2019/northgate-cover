package com.northgate.quoting.infrastructure.persistence.entity;

import com.northgate.quoting.domain.model.ReviewReasonCode;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.util.UUID;

/** A row of {@code quote_review_reason}. Only inserted, so it has no version. */
@Entity
@Table(name = "quote_review_reason")
public class QuoteReviewReasonEntity {

    @Id
    UUID id;

    @Column(name = "quote_id", nullable = false)
    UUID quoteId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 30)
    ReviewReasonCode code;

    @Column(nullable = false, precision = 12, scale = 2)
    BigDecimal threshold;
}
