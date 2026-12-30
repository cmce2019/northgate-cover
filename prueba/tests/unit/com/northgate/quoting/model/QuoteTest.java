package com.northgate.quoting.model;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

import com.northgate.quoting.review.ReviewRule;
import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.PremiumRating;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.Agent;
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
    private static final ReviewRule NO_REVIEW = new ReviewRule(List.of());

    private Quote create(LocalDate startDate) {
        var request = new QuoteTerms("Example Bakery", BusinessType.RETAIL_SHOP, Money.of("300000.00"), startDate);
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
        assertThat(create(LocalDate.parse("2027-01-23")).status(day)).isEqualTo(status);
    }

    private static final UUID POLICY_ID = UUID.randomUUID();

    private static BusinessRuleViolation rejection(Quote quote, LocalDate today) {
        return catchThrowableOfType(BusinessRuleViolation.class, () -> quote.convert(POLICY_ID, "NC-000001", today));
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
}
