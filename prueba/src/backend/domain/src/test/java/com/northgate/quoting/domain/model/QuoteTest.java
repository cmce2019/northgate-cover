package com.northgate.quoting.domain.model;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.northgate.quoting.domain.error.QuoteNotFound;
import com.northgate.quoting.domain.review.ReviewRule;
import com.northgate.rating.api.AppliedRating;
import com.northgate.rating.api.BusinessType;
import com.northgate.rating.api.PremiumRating;
import com.northgate.rating.api.RatedPremium;
import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.Money;
import com.northgate.shared.ViolationKind;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Optional;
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

    private static final ReviewReason REASON = new ReviewReason(ReviewReasonCode.HIGH_VALUE, Money.of("200000.00"));
    private static final ReviewRule NO_REVIEW = new ReviewRule(List.of());

    private Quote create(LocalDate startDate) {
        var request = new QuoteRequest("Example Bakery", BusinessType.RETAIL_SHOP, Money.of("300000.00"), startDate);
        return Quote.create(
                new QuoteId(UUID.randomUUID()),
                request,
                new Agent("a", "Agent A"),
                NOW,
                TODAY,
                RULES,
                NO_REVIEW,
                rating);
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
        var request = new QuoteRequest("Example Bakery", BusinessType.OFFICE, Money.of("10000.00"), TODAY);

        Quote quote = Quote.create(id, request, new Agent("a", "Agent A"), NOW, TODAY, RULES, NO_REVIEW, rating);

        assertThat(quote.id()).isEqualTo(id);
    }

    @Test
    void R07_AC1_asks_the_review_rule_once_and_keeps_its_reasons() {
        var asked = new ArrayList<String>();
        var rule = new ReviewRule(List.of((type, value) -> {
            asked.add(type + " " + value);
            return Optional.of(REASON);
        }));
        var request = new QuoteRequest("Example Bakery", BusinessType.OFFICE, Money.of("300000.00"), TODAY);

        Quote quote = Quote.create(
                new QuoteId(UUID.randomUUID()), request, new Agent("a", "Agent A"), NOW, TODAY, RULES, rule, rating);

        assertThat(quote.reviewReasons()).containsExactly(REASON);
        assertThat(quote.reviewReasons()).containsExactly(REASON);
        assertThat(asked).containsExactly("OFFICE 300000.00");
        assertThatThrownBy(() -> quote.reviewReasons().clear()).isInstanceOf(UnsupportedOperationException.class);
    }

    @Test
    void R07_AC1_a_value_that_cannot_be_rated_keeps_its_error_and_is_not_reviewed() {
        var request = new QuoteRequest("Example Bakery", BusinessType.OFFICE, Money.of("1.00"), TODAY);
        var rule = new ReviewRule(List.of((type, value) -> {
            throw new AssertionError("asked before the rating");
        }));
        PremiumRating rejecting = (type, value) -> {
            throw new IllegalArgumentException("outside the limits");
        };

        assertThatThrownBy(() -> Quote.create(
                        new QuoteId(UUID.randomUUID()),
                        request,
                        new Agent("a", "Agent A"),
                        NOW,
                        TODAY,
                        RULES,
                        rule,
                        rejecting))
                .hasMessage("outside the limits");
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
        var request =
                new QuoteRequest("Old Shop", BusinessType.OFFICE, Money.of("1.00"), LocalDate.parse("2000-01-01"));

        Quote quote = Quote.restore(
                new QuoteId(UUID.randomUUID()),
                request,
                PREMIUM,
                LocalDate.parse("2027-03-01"),
                new Agent("z", "Agent Z"),
                NOW,
                List.of(REASON),
                null,
                new IssuedPolicy(POLICY_ID, "NC-000007"));

        assertThat(quote.premium()).isEqualTo(PREMIUM);
        assertThat(quote.validUntil()).isEqualTo(LocalDate.parse("2027-03-01"));
        assertThat(rated).isEmpty();
        assertThat(quote.reviewReasons()).containsExactly(REASON);
        assertThat(quote.policy()).contains(new IssuedPolicy(POLICY_ID, "NC-000007"));
    }

    @Test
    void R01_AC6_a_missing_quote_has_its_code() {
        var violation = new QuoteNotFound();

        assertThat(violation.code()).isEqualTo("QUOTE_NOT_FOUND");
        assertThat(violation.kind()).isEqualTo(ViolationKind.NOT_FOUND);
        assertThat(violation.field()).isEmpty();
    }

    private static final UUID POLICY_ID = UUID.randomUUID();

    private static BusinessRuleViolation rejection(Quote quote, LocalDate today) {
        return catchThrowableOfType(BusinessRuleViolation.class, () -> quote.convert(POLICY_ID, "NC-000001", today));
    }

    @Test
    void R02_AC3_a_converted_quote_keeps_its_policy_and_is_issued_also_after_its_last_valid_day() {
        Quote quote = create(TODAY);
        assertThat(quote.policy()).isEmpty();

        quote.convert(POLICY_ID, "NC-000001", TODAY);

        assertThat(quote.policy()).contains(new IssuedPolicy(POLICY_ID, "NC-000001"));
        assertThat(quote.status(TODAY)).isEqualTo(QuoteStatus.ISSUED);
        assertThat(quote.status(TODAY.plusDays(100))).isEqualTo(QuoteStatus.ISSUED);
    }

    @Test
    void R02_AC3_an_issued_quote_is_not_converted_again_whatever_the_date() {
        Quote quote = create(TODAY);
        quote.convert(POLICY_ID, "NC-000001", TODAY);

        BusinessRuleViolation violation = rejection(quote, TODAY.plusDays(100));

        assertThat(violation.code()).isEqualTo("QUOTE_ALREADY_ISSUED");
        assertThat(violation.kind()).isEqualTo(ViolationKind.CONFLICT);
        assertThat(violation.params()).isEmpty();
    }

    @Test
    void R02_AC2_a_quote_is_converted_on_its_last_valid_day_but_not_after_it() {
        LocalDate start = LocalDate.parse("2027-02-21");
        Quote last = create(start);
        last.convert(POLICY_ID, "NC-000001", LocalDate.parse("2027-01-22"));
        assertThat(last.policy()).isPresent();

        Quote late = create(start);
        BusinessRuleViolation violation = rejection(late, LocalDate.parse("2027-01-23"));

        assertThat(violation.code()).isEqualTo("QUOTE_EXPIRED");
        assertThat(violation.kind()).isEqualTo(ViolationKind.RULE);
        assertThat(violation.params()).isEqualTo(Map.of("validUntil", "2027-01-22"));
        assertThat(late.policy()).isEmpty();
    }

    @Test
    void R02_AC5_a_quote_is_not_converted_after_its_start_date() {
        Quote quote = create(TODAY);

        BusinessRuleViolation violation = rejection(quote, TODAY.plusDays(1));

        assertThat(violation.code()).isEqualTo("QUOTE_START_DATE_PASSED");
        assertThat(violation.kind()).isEqualTo(ViolationKind.RULE);
        assertThat(violation.params()).isEqualTo(Map.of("startDate", "2026-12-23"));
        assertThat(quote.policy()).isEmpty();
    }

    @Test
    void R02_AC5_an_expired_quote_is_expired_even_if_its_start_date_passed() {
        assertThat(rejection(create(TODAY), TODAY.plusDays(31)).code()).isEqualTo("QUOTE_EXPIRED");
    }
}
