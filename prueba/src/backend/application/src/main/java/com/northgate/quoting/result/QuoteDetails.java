package com.northgate.quoting.result;

import com.northgate.quoting.model.Quote;
import com.northgate.quoting.model.QuoteStatus;

/** A quote and its status today, so that the web layer needs no clock. */
public record QuoteDetails(Quote quote, QuoteStatus status) {}
