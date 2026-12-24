package com.northgate.quoting.application.result;

import com.northgate.quoting.domain.model.Quote;
import com.northgate.quoting.domain.model.QuoteStatus;

/** A quote and its status today, so that the web layer needs no clock. */
public record QuoteDetails(Quote quote, QuoteStatus status) {}
