package com.northgate.quoting.domain.repository;

import com.northgate.quoting.domain.model.Quote;
import com.northgate.quoting.domain.model.QuoteId;
import java.util.Optional;

public interface QuoteRepository {

    void save(Quote quote);

    Optional<Quote> findById(QuoteId id);

    /** Also locks the quote until the transaction ends, so that nobody else changes it meanwhile. */
    Optional<Quote> findForUpdate(QuoteId id);
}
