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
import com.northgate.quoting.port.QuoteListQuery;
import com.northgate.quoting.port.QuoteSort;
import com.northgate.quoting.port.SortDirection;
import com.northgate.quoting.repository.QuoteRepository;
import com.northgate.quoting.result.QuotePage;
import com.northgate.quoting.result.QuoteSummary;
import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.Money;
import com.northgate.support.PostgresContainers;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.Comparator;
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

    @Test
    void S13_AC4_save_writes_a_new_quote_with_its_reasons_and_a_review_before_the_commit() {
        Quote quote = quote(REASONS, null);
        var review = new Review(ReviewDecision.APPROVED, "Seen", new Agent("agent-b", "Agent B"), NOW);

        transaction.executeWithoutResult(status -> {
            quotes.save(quote);

            assertThat(reviewStatusRows(quote)).containsExactly("PENDING");
            assertThat(reasonRows(quote)).hasSize(2);
        });
        transaction.executeWithoutResult(status -> {
            Quote locked = quotes.findForUpdate(quote.id()).orElseThrow();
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

            assertThat(reviewStatusRows(quote)).containsExactly("APPROVED");
        });
    }

    /** Read by JDBC in the running transaction, so Hibernate does not write first as it does before its own queries. */
    private List<String> reviewStatusRows(Quote quote) {
        return jdbc.queryForList(
                "select review_status from quote where id = ?",
                String.class,
                quote.id().value());
    }

    @Test
    void S16_AC2_an_update_of_a_quote_names_only_the_columns_that_the_backend_may_update() {
        Quote saved = save(quote(REASONS, null));
        var other = new Agent("agent-b", "Agent B");

        rejectingUpdatesOfOtherColumns(() -> {
            transaction.executeWithoutResult(status -> {
                Quote locked = quotes.findForUpdate(saved.id()).orElseThrow();
                locked.review(ReviewDecision.APPROVED, "Seen", other, NOW, TODAY);
                quotes.save(locked);
            });
            transaction.executeWithoutResult(status -> {
                Quote locked = quotes.findForUpdate(saved.id()).orElseThrow();
                locked.convert(
                        UUID.randomUUID(), "NC-" + saved.id().value().toString().substring(24), TODAY);
                quotes.save(locked);
            });
        });

        assertThat(quotes.findById(saved.id()).orElseThrow().policy()).isPresent();
    }

    /** A trigger of columns fires when an update names one of them, also with the value that it had. */
    private void rejectingUpdatesOfOtherColumns(Runnable work) {
        String others = jdbc.queryForObject(
                "select string_agg(column_name, ', ') from information_schema.columns"
                        + " where table_schema = 'public' and table_name = 'quote' and column_name not in"
                        + " ('review_status', 'review_comment', 'reviewed_by_id', 'reviewed_by_name', 'reviewed_at',"
                        + " 'policy_id', 'policy_number', 'version')",
                String.class);
        jdbc.execute("create function reject_column() returns trigger language plpgsql as"
                + " $$ begin raise exception 'the update names another column'; end $$");
        jdbc.execute("create trigger other_column before update of " + others
                + " on quote for each row execute function reject_column()");
        try {
            work.run();
        } finally {
            jdbc.execute("drop function reject_column() cascade");
        }
    }

    @Autowired
    private QuoteListQuery list;

    /** One quote for each way to a status. All stored here have their last valid day 30 days after 23 December. */
    private void saveOneOfEachKind() {
        var other = new Agent("agent-b", "Agent B");
        var approved = new Review(ReviewDecision.APPROVED, "Yes", other, NOW);
        var rejected = new Review(ReviewDecision.REJECTED, "No", other, NOW);
        for (Quote quote : List.of(
                quote(List.of(), null), quote(REASONS, null), quote(REASONS, approved), quote(REASONS, rejected))) {
            save(quote);
        }
        for (Quote quote : List.of(quote(List.of(), null), quote(REASONS, approved))) {
            quote.convert(
                    UUID.randomUUID(), "NC-" + quote.id().value().toString().substring(24), TODAY);
            save(quote);
        }
    }

    private QuotePage page(QuoteStatus status, LocalDate today, int page, int size) {
        return transaction.execute(transactionStatus -> list.find(status, null, SortDirection.ASC, today, page, size));
    }

    @Test
    void R07_AC8_each_filter_agrees_with_the_status_of_the_quote_on_the_last_valid_day_and_the_next() {
        saveOneOfEachKind();

        for (LocalDate day : List.of(TODAY, TODAY.plusDays(1), TODAY.plusDays(30), TODAY.plusDays(31))) {
            List<QuoteSummary> all = page(null, day, 0, 1000).items();
            assertThat(all)
                    .allSatisfy(row -> assertThat(row.status())
                            .isEqualTo(quotes.findById(new QuoteId(row.id()))
                                    .orElseThrow()
                                    .status(day)));
            for (QuoteStatus status : QuoteStatus.values()) {
                List<QuoteSummary> expected =
                        all.stream().filter(row -> row.status() == status).toList();
                QuotePage filtered = page(status, day, 0, 1000);
                assertThat(filtered.items()).as("%s on %s", status, day).isEqualTo(expected);
                assertThat(filtered.totalItems()).as("%s on %s", status, day).isEqualTo(expected.size());
            }
        }
        assertThat(page(null, TODAY, 0, 1000).items())
                .extracting(QuoteSummary::status)
                .contains(QuoteStatus.READY, QuoteStatus.PENDING_REVIEW, QuoteStatus.REJECTED, QuoteStatus.ISSUED);
    }

    @Test
    void S31_AC1_a_passed_start_date_moves_open_quotes_from_ready_and_waiting_to_their_own_filter() {
        jdbc.execute("truncate quote, quote_review_reason");
        // All start on 23 December: one ready, one waiting, one approved, one rejected and two issued.
        saveOneOfEachKind();

        assertTotals(TODAY, Map.of(QuoteStatus.READY, 2L, QuoteStatus.PENDING_REVIEW, 1L));
        assertTotals(TODAY.plusDays(1), Map.of(QuoteStatus.START_DATE_PASSED, 3L));
        assertTotals(TODAY.plusDays(30), Map.of(QuoteStatus.START_DATE_PASSED, 3L));
        assertTotals(TODAY.plusDays(31), Map.of(QuoteStatus.EXPIRED, 3L));
    }

    /** Besides the rejected quote and the two issued ones, which keep their status. */
    private void assertTotals(LocalDate day, Map<QuoteStatus, Long> open) {
        for (QuoteStatus status : QuoteStatus.values()) {
            long expected = switch (status) {
                case REJECTED -> 1;
                case ISSUED -> 2;
                default -> open.getOrDefault(status, 0L);
            };
            QuotePage filtered = page(status, day, 0, 1000);
            assertThat(filtered.totalItems()).as("%s on %s", status, day).isEqualTo(expected);
            assertThat(filtered.items())
                    .as("%s on %s", status, day)
                    .hasSize((int) expected)
                    .allSatisfy(row -> assertThat(row.status()).isEqualTo(status));
        }
    }

    /** Each column has its own order of the three quotes, so no other column gives the same. */
    @Test
    void S19_AC1_each_order_sorts_by_its_column_and_backwards_the_other_way() {
        jdbc.execute("truncate quote, quote_review_reason");
        Quote first = stored("beta", "20000.00", "300.00", 1, 30);
        Quote second = stored("Gamma", "9000.00", "200.00", 3, 10);
        Quote third = stored("alpha", "100000.00", "1000.00", 2, 20);

        assertOrder(QuoteSort.BUSINESS_NAME, third, first, second);
        assertOrder(QuoteSort.INSURED_VALUE, second, first, third);
        assertOrder(QuoteSort.ANNUAL_PREMIUM, second, first, third);
        assertOrder(QuoteSort.START_DATE, first, third, second);
        assertOrder(QuoteSort.VALID_UNTIL, second, third, first);
    }

    private Quote stored(String name, String insuredValue, String premium, int startsIn, int validFor) {
        Quote like = quote(List.of(), null);
        return save(Quote.restore(
                like.id(),
                new QuoteTerms(name, BusinessType.WORKSHOP, Money.of(insuredValue), TODAY.plusDays(startsIn)),
                new RatedPremium(Money.of(premium), like.premium().applied()),
                TODAY.plusDays(validFor),
                like.createdBy(),
                NOW,
                List.of(),
                null,
                null));
    }

    private void assertOrder(QuoteSort sort, Quote... ascending) {
        List<UUID> expected =
                Arrays.stream(ascending).map(quote -> quote.id().value()).toList();
        assertThat(ids(sort, SortDirection.ASC)).as("%s ASC", sort).isEqualTo(expected);
        assertThat(ids(sort, SortDirection.DESC)).as("%s DESC", sort).isEqualTo(expected.reversed());
    }

    private List<UUID> ids(QuoteSort sort, SortDirection direction) {
        return transaction.execute(status -> list.find(null, sort, direction, TODAY, 0, 20).items().stream()
                .map(QuoteSummary::id)
                .toList());
    }

    @Test
    void R07_AC8_a_page_has_its_rows_by_newest_and_then_id_and_none_after_the_last() {
        saveOneOfEachKind();
        QuotePage all = page(null, TODAY, 0, 1000);

        QuotePage second = page(null, TODAY, 1, 2);

        assertThat(all.items()).extracting(row -> row.id().toString()).isSortedAccordingTo(Comparator.reverseOrder());
        assertThat(second.items()).isEqualTo(all.items().subList(2, 4));
        assertThat(second.totalItems()).isEqualTo(all.totalItems());
        assertThat(page(null, TODAY, Integer.MAX_VALUE, 100).items()).isEmpty();
        assertThat(page(null, TODAY, Integer.MAX_VALUE, 100).totalItems()).isEqualTo(all.totalItems());
        assertThatThrownBy(() -> all.items().clear()).isInstanceOf(UnsupportedOperationException.class);
    }
}
