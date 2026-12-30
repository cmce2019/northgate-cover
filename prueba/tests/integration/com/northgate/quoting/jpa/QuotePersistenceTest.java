package com.northgate.quoting.jpa;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.app.NorthgateApplication;
import com.northgate.quoting.model.Quote;
import com.northgate.quoting.model.QuoteId;
import com.northgate.quoting.model.QuoteTerms;
import com.northgate.quoting.model.Review;
import com.northgate.quoting.model.ReviewReason;
import com.northgate.quoting.port.QuoteListQuery;
import com.northgate.quoting.port.QuoteSort;
import com.northgate.quoting.repository.QuoteRepository;
import com.northgate.quoting.result.QuoteSummary;
import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.Agent;
import com.northgate.shared.Money;
import com.northgate.shared.SortDirection;
import com.northgate.support.PostgresContainers;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.Arrays;
import java.util.List;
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

    @Autowired
    private QuoteListQuery list;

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
}
