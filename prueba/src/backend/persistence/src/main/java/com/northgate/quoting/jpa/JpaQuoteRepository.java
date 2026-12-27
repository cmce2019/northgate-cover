package com.northgate.quoting.infrastructure.persistence.repository;

import com.northgate.quoting.application.port.IdGenerator;
import com.northgate.quoting.domain.model.Quote;
import com.northgate.quoting.domain.model.QuoteId;
import com.northgate.quoting.domain.repository.QuoteRepository;
import com.northgate.quoting.infrastructure.persistence.entity.QuoteEntity;
import com.northgate.quoting.infrastructure.persistence.entity.QuoteEntityMapper;
import jakarta.persistence.EntityManager;
import java.util.Optional;
import org.springframework.stereotype.Repository;

@Repository
class JpaQuoteRepository implements QuoteRepository {

    private final SpringDataQuotes rows;
    private final SpringDataQuoteReviewReasons reasons;
    private final EntityManager entities;
    private final IdGenerator ids;

    JpaQuoteRepository(
            SpringDataQuotes rows, SpringDataQuoteReviewReasons reasons, EntityManager entities, IdGenerator ids) {
        this.rows = rows;
        this.reasons = reasons;
        this.entities = entities;
        this.ids = ids;
    }

    /**
     * A stored quote only changes when it is reviewed or issued: its reasons are written with the new quote.
     *
     * <p>It writes before it returns. A write that is left to the commit and fails there is answered as an unexpected
     * error, not as a lost connection.
     */
    @Override
    public void save(Quote quote) {
        Optional<QuoteEntity> stored = rows.findById(quote.id().value());
        if (stored.isPresent()) {
            rows.save(QuoteEntityMapper.update(quote, stored.get()));
        } else {
            rows.save(QuoteEntityMapper.toEntity(quote));
            quote.reviewReasons()
                    .forEach(reason -> entities.persist(QuoteEntityMapper.toEntity(ids.newId(), quote.id(), reason)));
        }
        entities.flush();
    }

    @Override
    public Optional<Quote> findById(QuoteId id) {
        return rows.findById(id.value()).map(row -> withReasons(id, row));
    }

    @Override
    public Optional<Quote> findForUpdate(QuoteId id) {
        return rows.findForUpdate(id.value()).map(row -> withReasons(id, row));
    }

    /** A second query: PostgreSQL does not lock the rows of an outer join. */
    private Quote withReasons(QuoteId id, QuoteEntity row) {
        return QuoteEntityMapper.toQuote(row, reasons.findByQuoteId(id.value()));
    }
}
