package com.northgate.quoting.application;

import com.northgate.quoting.domain.Quote;
import com.northgate.quoting.domain.QuoteStatus;

/** A quote and its status today, so that the web layer needs no clock. */
public record QuoteDetails(Quote quote, QuoteStatus status) {}
