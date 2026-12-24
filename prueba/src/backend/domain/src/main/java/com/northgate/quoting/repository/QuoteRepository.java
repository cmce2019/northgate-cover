package com.northgate.quoting.repository;

import com.northgate.quoting.model.Quote;
import com.northgate.quoting.model.QuoteId;
import java.util.Optional;

public interface QuoteRepository {

    void save(Quote quote);

    Optional<Quote> findById(QuoteId id);
}
