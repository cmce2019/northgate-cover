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

    /** Only inserts: nothing changes a quote yet. */
    @Override
    public void save(Quote quote) {
        rows.save(QuoteEntityMapper.toEntity(quote));
    }

    @Override
    public Optional<Quote> findById(QuoteId id) {
        return rows.findById(id.value()).map(QuoteEntityMapper::toQuote);
    }
}
