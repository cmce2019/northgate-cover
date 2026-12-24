package com.northgate.quoting.infrastructure.persistence;

import com.northgate.quoting.domain.Quote;
import com.northgate.quoting.domain.QuoteId;
import com.northgate.quoting.domain.QuoteRepository;
import java.util.Optional;
import org.springframework.stereotype.Repository;

@Repository
class JpaQuoteRepository implements QuoteRepository {

    private final SpringDataQuotes rows;

    JpaQuoteRepository(SpringDataQuotes rows) {
        this.rows = rows;
    }

    /** A stored quote only changes when it is issued. */
    @Override
    public void save(Quote quote) {
        QuoteEntity row = rows.findById(quote.id().value())
                .map(stored -> QuoteEntityMapper.update(quote, stored))
                .orElseGet(() -> QuoteEntityMapper.toEntity(quote));
        rows.save(row);
    }

    @Override
    public Optional<Quote> findById(QuoteId id) {
        return rows.findById(id.value()).map(QuoteEntityMapper::toQuote);
    }

    @Override
    public Optional<Quote> findForUpdate(QuoteId id) {
        return rows.findForUpdate(id.value()).map(QuoteEntityMapper::toQuote);
    }
}
