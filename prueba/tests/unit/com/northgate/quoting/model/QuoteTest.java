package com.northgate.quoting.model;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.northgate.quoting.error.QuoteNotFound;
import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.PremiumRating;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.Money;
import com.northgate.shared.ViolationKind;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;

class QuoteTest {

    private static final LocalDate TODAY = LocalDate.parse("2026-12-23");
    private static final Instant NOW = Instant.parse("2026-12-23T09:15:30.123456Z");
    private static final QuotingRules RULES = new QuotingRules(60, 30);
    private static final RatedPremium PREMIUM = new RatedPremium(
            Money.of("630.00"),
            new AppliedRating(
                    new BigDecimal("2.10"),
                    Money.of("500000.00"),
                    new BigDecimal("1.10"),
                    Money.of("150.00"),
                    false,
                    false));

    private final List<String> rated = new ArrayList<>();
    private final PremiumRating rating = (type, value) -> {
        rated.add(type + " " + value);
        return PREMIUM;
    };

    private Quote create(LocalDate startDate) {
        var request = new QuoteTerms("Example Bakery", BusinessType.RETAIL_SHOP, Money.of("300000.00"), startDate);
        return Quote.create(
                new QuoteId(UUID.randomUUID()), request, new Agent("a", "Agent A"), NOW, TODAY, RULES, rating);
    }

    @Test
    void R01_AC1_keeps_the_rated_premium_and_the_last_valid_day() {
        Quote quote = create(TODAY);

        assertThat(rated).containsExactly("RETAIL_SHOP 300000.00");
        assertThat(quote.premium()).isEqualTo(PREMIUM);
        assertThat(quote.validUntil()).isEqualTo(LocalDate.parse("2027-01-22"));
        assertThat(quote.createdAt()).isEqualTo(NOW);
        assertThat(quote.createdBy()).isEqualTo(new Agent("a", "Agent A"));
        assertThat(quote.request().businessName()).isEqualTo("Example Bakery");
    }

    @Test
    void R01_AC1_keeps_the_id_it_was_given() {
        var id = new QuoteId(UUID.randomUUID());
        var request = new QuoteTerms("Example Bakery", BusinessType.OFFICE, Money.of("10000.00"), TODAY);

        Quote quote = Quote.create(id, request, new Agent("a", "Agent A"), NOW, TODAY, RULES, rating);

        assertThat(quote.id()).isEqualTo(id);
    }

    @ParameterizedTest
    @CsvSource({"2026-12-23", "2027-02-21"})
    void R01_AC4_accepts_the_first_and_last_start_date(LocalDate startDate) {
        assertThat(create(startDate).request().startDate()).isEqualTo(startDate);
    }

    @ParameterizedTest
    @CsvSource({"2026-12-22", "2027-02-22"})
    void R01_AC4_rejects_another_start_date_without_rating(LocalDate startDate) {
        assertThatThrownBy(() -> create(startDate)).isInstanceOfSatisfying(BusinessRuleViolation.class, violation -> {
            assertThat(violation.code()).isEqualTo("START_DATE_OUT_OF_RANGE");
            assertThat(violation.kind()).isEqualTo(ViolationKind.RULE);
            assertThat(violation.field()).contains("startDate");
            assertThat(violation.params()).isEqualTo(Map.of("min", "2026-12-23", "max", "2027-02-21"));
        });
        assertThat(rated).isEmpty();
    }

    @ParameterizedTest
    @CsvSource({"2026-12-23, READY", "2027-01-22, READY", "2027-01-23, EXPIRED"})
    void R01_AC6_expires_after_the_last_valid_day(LocalDate day, QuoteStatus status) {
        assertThat(create(TODAY).status(day)).isEqualTo(status);
    }

    @Test
    void R01_AC6_restores_a_stored_quote_without_checking_it_again() {
        var request = new QuoteTerms("Old Shop", BusinessType.OFFICE, Money.of("1.00"), LocalDate.parse("2000-01-01"));

        Quote quote = Quote.restore(
                new QuoteId(UUID.randomUUID()),
                request,
                PREMIUM,
                LocalDate.parse("2027-03-01"),
                new Agent("z", "Agent Z"),
                NOW);

        assertThat(quote.premium()).isEqualTo(PREMIUM);
        assertThat(quote.validUntil()).isEqualTo(LocalDate.parse("2027-03-01"));
        assertThat(rated).isEmpty();
    }

    @Test
    void R01_AC6_a_missing_quote_has_its_code() {
        var violation = new QuoteNotFound();

        assertThat(violation.code()).isEqualTo("QUOTE_NOT_FOUND");
        assertThat(violation.kind()).isEqualTo(ViolationKind.NOT_FOUND);
        assertThat(violation.field()).isEmpty();
    }
}
