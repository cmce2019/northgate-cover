package com.northgate.quoting.entity;

import com.northgate.quoting.model.ReviewReasonCode;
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
    public UUID id;

    @Column(name = "quote_id", nullable = false)
    public UUID quoteId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 30)
    public ReviewReasonCode code;

    @Column(nullable = false, precision = 12, scale = 2)
    public BigDecimal threshold;
}
