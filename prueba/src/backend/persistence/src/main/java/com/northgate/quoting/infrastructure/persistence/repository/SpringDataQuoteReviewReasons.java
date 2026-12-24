package com.northgate.quoting.infrastructure.persistence.repository;

import com.northgate.quoting.infrastructure.persistence.entity.QuoteReviewReasonEntity;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface SpringDataQuoteReviewReasons extends JpaRepository<QuoteReviewReasonEntity, UUID> {

    List<QuoteReviewReasonEntity> findByQuoteId(UUID quoteId);
}
