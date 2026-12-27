package com.northgate.acceptance.quoting;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.EveryValue;
import com.northgate.acceptance.Postgres;
import com.northgate.app.NorthgateApplication;
import com.northgate.quoting.model.Agent;
import com.northgate.quoting.model.IssuedPolicy;
import com.northgate.quoting.model.Quote;
import com.northgate.quoting.model.QuoteId;
import com.northgate.quoting.model.QuoteTerms;
import com.northgate.quoting.model.Review;
import com.northgate.quoting.model.ReviewDecision;
import com.northgate.quoting.model.ReviewReason;
import com.northgate.quoting.model.ReviewReasonCode;
import com.northgate.quoting.repository.QuoteRepository;
import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.Money;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * A field that a mapper forgets is found here. The values belong to no real quote: each one is different, and restoring checks no rule.
 * It always compares with what was saved. Two reads would both lack the field.
 */
@SpringBootTest(classes = NorthgateApplication.class, webEnvironment = WebEnvironment.MOCK)
class StoredQuoteAcceptanceTest {

    private static final PostgreSQLContainer DATABASE = Postgres.create();
    private static final List<ReviewReason> REASONS = List.of(
            new ReviewReason(ReviewReasonCode.HIGH_VALUE, Money.of("1000000.00")),
            new ReviewReason(ReviewReasonCode.HIGH_RISK_BUSINESS, Money.of("500000.00")));

    @Autowired
    QuoteRepository quotes;

    @Autowired
    TransactionTemplate transaction;

    @Autowired
    JdbcClient database;

    @DynamicPropertySource
    static void database(DynamicPropertyRegistry registry) {
        DATABASE.start();
        registry.add("spring.datasource.url", DATABASE::getJdbcUrl);
        registry.add("spring.datasource.username", DATABASE::getUsername);
        registry.add("spring.datasource.password", DATABASE::getPassword);
    }

    @AfterAll
    static void stop() {
        DATABASE.stop();
    }

    private static Quote quote(QuoteId id, boolean loading, boolean minimum, Review review, IssuedPolicy policy) {
        var applied = new AppliedRating(new BigDecimal("4.50"), Money.of("500001.00"), new BigDecimal("1.10"), Money.of("150.00"),
                loading, minimum);
        return Quote.restore(id,
                new QuoteTerms("Stored Workshop", BusinessType.WORKSHOP, Money.of("1500000.00"), LocalDate.parse("2027-01-10")),
                new RatedPremium(Money.of("7425.00"), applied), LocalDate.parse("2027-01-22"), new Agent("agent-a", "Agent A"),
                Instant.parse("2026-12-23T09:15:30.123456Z"), REASONS, review, policy);
    }

    private static Review review(ReviewDecision decision) {
        return new Review(decision, "Seen by a second person", new Agent("agent-b", "Agent B"), Instant.parse("2026-12-24T10:16:31.654321Z"));
    }

    private static QuoteId newId() {
        return new QuoteId(UUID.randomUUID());
    }

    private void save(Quote quote) {
        transaction.executeWithoutResult(status -> quotes.save(quote));
    }

    /** The two ways to read a quote, and what the database keeps that a quote calculates or does not show. */
    private void assertStored(Quote expected, String reviewStatus, long revision) {
        Quote read = transaction.execute(status -> quotes.findById(expected.id()).orElseThrow());
        assertThat(read).usingRecursiveComparison().isEqualTo(expected);
        Quote locked = transaction.execute(status -> quotes.findForUpdate(expected.id()).orElseThrow());
        assertThat(locked).usingRecursiveComparison().isEqualTo(expected);
        assertThat(database.sql("select review_status, version from quote where id = ?").param(expected.id().value()).query().singleRow())
                .isEqualTo(Map.of("review_status", reviewStatus, "version", revision));
    }

    @Test
    void S37_AC6_a_new_quote_with_every_value_is_read_as_it_was_saved() {
        Quote approved = quote(newId(), true, false, review(ReviewDecision.APPROVED), new IssuedPolicy(UUID.randomUUID(), "NC-900001"));
        Quote rejected = quote(newId(), false, true, review(ReviewDecision.REJECTED), new IssuedPolicy(UUID.randomUUID(), "NC-900002"));
        EveryValue.isSetIn(approved, rejected);

        save(approved);
        save(rejected);

        assertStored(approved, "APPROVED", 0);
        assertStored(rejected, "REJECTED", 0);
    }

    /** A stored quote is written by other lines than a new one. Everything that can change later changes here. */
    @Test
    void S37_AC6_a_stored_quote_that_is_reviewed_and_issued_is_read_as_it_was_saved() {
        QuoteId id = newId();
        Quote created = quote(id, true, false, null, null);
        save(created);
        assertStored(created, "PENDING", 0);
        Quote changed = quote(id, true, false, review(ReviewDecision.APPROVED), new IssuedPolicy(UUID.randomUUID(), "NC-900003"));

        save(changed);

        assertStored(changed, "APPROVED", 1);
    }

    /** Only a new review needs a comment. */
    @ParameterizedTest
    @ValueSource(strings = {"", "  "})
    void S40_AC1_a_stored_review_with_an_empty_comment_is_read_as_it_was_saved(String comment) {
        var review = new Review(ReviewDecision.APPROVED, comment, new Agent("agent-b", "Agent B"), Instant.parse("2026-12-24T10:16:31.654321Z"));
        Quote quote = quote(newId(), true, false, review, null);

        save(quote);

        assertStored(quote, "APPROVED", 0);
        Quote read = transaction.execute(status -> quotes.findById(quote.id()).orElseThrow());
        assertThat(read.review()).contains(review);
    }
}
