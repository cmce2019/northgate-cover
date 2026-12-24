package com.northgate.quoting.domain;

import java.util.Optional;

public interface QuoteRepository {

    void save(Quote quote);

    Optional<Quote> findById(QuoteId id);
}
