package com.northgate.quoting.controller;

import com.northgate.quoting.request.CreateQuoteRequest;
import com.northgate.quoting.request.QuoteListRequest;
import com.northgate.quoting.request.ReviewQuoteRequest;
import com.northgate.quoting.response.QuotePageResponse;
import com.northgate.quoting.response.QuoteResponse;
import com.northgate.quoting.service.CreateQuote;
import com.northgate.quoting.service.GetQuote;
import com.northgate.quoting.service.ListQuotes;
import com.northgate.quoting.service.ReviewQuote;
import jakarta.validation.Valid;
import java.net.URI;
import java.util.UUID;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(QuoteController.PATH)
class QuoteController {

    static final String PATH = "/api/v1/quotes";

    private final CreateQuote createQuote;
    private final GetQuote getQuote;

    private final ReviewQuote reviewQuote;

    private final ListQuotes listQuotes;

    QuoteController(CreateQuote createQuote, GetQuote getQuote, ReviewQuote reviewQuote, ListQuotes listQuotes) {
        this.listQuotes = listQuotes;
        this.reviewQuote = reviewQuote;
        this.createQuote = createQuote;
        this.getQuote = getQuote;
    }

    /** {@code Location} has no host: behind Nginx the API does not know the one of the browser. */
    @PostMapping
    ResponseEntity<QuoteResponse> create(@Valid @RequestBody CreateQuoteRequest request) {
        QuoteResponse quote = QuoteResponse.of(createQuote.create(request.toDomain()));
        return ResponseEntity.created(URI.create(PATH + "/" + quote.id())).body(quote);
    }

    @GetMapping
    QuotePageResponse list(@Valid QuoteListRequest request) {
        return QuotePageResponse.of(listQuotes.list(request.status(), request.page(), request.size()));
    }

    @GetMapping("/{quoteId}")
    QuoteResponse open(@PathVariable UUID quoteId) {
        return QuoteResponse.of(getQuote.byId(quoteId));
    }

    @PostMapping("/{quoteId}/review")
    QuoteResponse review(@PathVariable UUID quoteId, @Valid @RequestBody ReviewQuoteRequest request) {
        return QuoteResponse.of(reviewQuote.review(quoteId, request.toDecision(), request.comment()));
    }
}
