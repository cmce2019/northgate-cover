
package com.northgate.quoting.jpa;

import com.northgate.quoting.entity.QuoteEntity;
import com.northgate.quoting.entity.QuoteEntityMapper;
import com.northgate.quoting.model.Quote;
import com.northgate.quoting.model.QuoteId;
import com.northgate.quoting.port.IdGenerator;
import com.northgate.quoting.repository.QuoteRepository;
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
