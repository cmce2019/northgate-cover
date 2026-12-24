package com.northgate.quoting.jpa;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.northgate.app.NorthgateApplication;
import com.northgate.quoting.model.Agent;
import com.northgate.quoting.model.Quote;
import com.northgate.quoting.model.QuoteId;
import com.northgate.quoting.model.QuoteStatus;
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
import com.northgate.support.PostgresContainers;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.postgresql.PostgreSQLContainer;

@SpringBootTest(classes = NorthgateApplication.class, webEnvironment = WebEnvironment.MOCK)
class QuotePersistenceTest {

    private static final PostgreSQLContainer DATABASE = PostgresContainers.create();
    private static final Instant NOW = Instant.parse("2026-12-23T09:15:30.123456Z");
    private static final LocalDate TODAY = LocalDate.parse("2026-12-23");
    private static final List<ReviewReason> REASONS = List.of(
            new ReviewReason(ReviewReasonCode.HIGH_VALUE, Money.of("1000000.00")),
            new ReviewReason(ReviewReasonCode.HIGH_RISK_BUSINESS, Money.of("500000.00")));

    @Autowired
    private QuoteRepository quotes;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private JdbcTemplate jdbc;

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

    private static Quote quote(List<ReviewReason> reasons, Review review) {
        var rating = new AppliedRating(
                new BigDecimal("4.50"), Money.of("500000.00"), new BigDecimal("1.10"), Money.of("150.00"), true, false);
        return Quote.restore(
                new QuoteId(UUID.randomUUID()),
                new QuoteTerms("Stored Workshop", BusinessType.WORKSHOP, Money.of("1500000.00"), TODAY),
                new RatedPremium(Money.of("7425.00"), rating),
                TODAY.plusDays(30),
                new Agent("agent-a", "Agent A"),
                NOW,
                reasons,
                review,
                null);
    }

    private Quote save(Quote quote) {
        transaction.executeWithoutResult(status -> quotes.save(quote));
        return quote;
    }

    private List<Map<String, Object>> reasonRows(Quote quote) {
        return jdbc.queryForList(
                "select * from quote_review_reason where quote_id = ? order by code",
                quote.id().value());
    }

    @Test
    void R07_AC1_a_quote_is_read_with_its_reasons_in_their_order_and_they_cannot_be_changed() {
        Quote saved = save(quote(REASONS, null));

        Quote stored = quotes.findById(saved.id()).orElseThrow();

        assertThat(stored).usingRecursiveComparison().isEqualTo(saved);
        assertThatThrownBy(() -> stored.reviewReasons().clear()).isInstanceOf(UnsupportedOperationException.class);
    }

    @Test
    void R07_AC4_a_review_is_read_with_the_same_values() {
        var review = new Review(ReviewDecision.REJECTED, "Too\nrisky", new Agent("agent-b", "Agent B"), NOW);

        Quote saved = save(quote(REASONS, review));

        assertThat(quotes.findById(saved.id()).orElseThrow().review()).contains(review);
    }

    @Test
    void R07_AC4_saving_a_locked_quote_again_stores_its_change_and_never_its_reasons() {
        Quote saved = save(quote(REASONS, null));
        var rows = reasonRows(saved);
        var review = new Review(ReviewDecision.APPROVED, "Seen", new Agent("agent-b", "Agent B"), NOW);

        transaction.executeWithoutResult(status -> {
            Quote locked = quotes.findForUpdate(saved.id()).orElseThrow();
            assertThat(locked.reviewReasons()).isEqualTo(REASONS);
            quotes.save(Quote.restore(
                    locked.id(),
                    locked.request(),
                    locked.premium(),
                    locked.validUntil(),
                    locked.createdBy(),
                    locked.createdAt(),
                    locked.reviewReasons(),
                    review,
                    null));
        });

        assertThat(quotes.findById(saved.id()).orElseThrow().review()).contains(review);
        assertThat(reasonRows(saved)).hasSize(2).isEqualTo(rows);
    }

    @Test
    void R07_AC4_every_constraint_of_the_review_has_a_name_of_its_own() {
        assertThat(jdbc.queryForList(
                        "select conname from pg_constraint where conrelid = 'quote_review_reason'::regclass"
                                + " or (conrelid = 'quote'::regclass and conname like 'quote_review%')",
                        String.class))
                .containsExactlyInAnyOrder(
                        "quote_review_status_required",
                        "quote_review_status_known",
                        "quote_review_complete",
                        "quote_review_reason_id_required",
                        "quote_review_reason_pk",
                        "quote_review_reason_quote_required",
                        "quote_review_reason_quote_fk",
                        "quote_review_reason_code_required",
                        "quote_review_reason_code_known",
                        "quote_review_reason_threshold_required",
                        "quote_review_reason_once");
    }
}
