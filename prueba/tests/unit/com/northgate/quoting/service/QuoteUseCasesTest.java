package com.northgate.quoting.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.northgate.quoting.contract.ConvertedQuote;
import com.northgate.quoting.error.QuoteNotFound;
import com.northgate.quoting.model.Agent;
import com.northgate.quoting.model.IssuedPolicy;
import com.northgate.quoting.model.Quote;
import com.northgate.quoting.model.QuoteId;
import com.northgate.quoting.model.QuoteStatus;
import com.northgate.quoting.model.QuoteTerms;
import com.northgate.quoting.model.QuotingRules;
import com.northgate.quoting.model.Review;
import com.northgate.quoting.model.ReviewDecision;
import com.northgate.quoting.port.CurrentAgent;
import com.northgate.quoting.port.QuoteListQuery;
import com.northgate.quoting.port.QuoteSort;
import com.northgate.quoting.port.SortDirection;
import com.northgate.quoting.repository.QuoteRepository;
import com.northgate.quoting.result.QuoteDetails;
import com.northgate.quoting.result.QuotePage;
import com.northgate.quoting.result.ReferenceData;
import com.northgate.quoting.review.HighValueCondition;
import com.northgate.quoting.review.ReviewRule;
import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.PremiumRating;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.rating.contract.RatingReference;
import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.Money;
import com.northgate.shared.ViolationKind;
import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.junit.jupiter.api.Test;

class QuoteUseCasesTest {

    private static final ZoneId MADRID = ZoneId.of("Europe/Madrid");
    private static final QuotingRules RULES = new QuotingRules(60, 30);
    private static final UUID ID = UUID.randomUUID();

    private final Map<QuoteId, Quote> stored = new HashMap<>();
    private final QuoteRepository quotes = new QuoteRepository() {
        @Override
        public void save(Quote quote) {
            assertThat(log.working).as("saved in a transaction of the log").isEqualTo(logged);
            stored.put(quote.id(), copy(quote));
        }

        @Override
        public Optional<Quote> findById(QuoteId id) {
            return Optional.ofNullable(stored.get(id)).map(QuoteUseCasesTest::copy);
        }

        @Override
        public Optional<Quote> findForUpdate(QuoteId id) {
            locked.add(id);
            return findById(id);
        }
    };
    private final InMemoryOperationLog log = new InMemoryOperationLog();
    /** A conversion has no line of its own. */
    private boolean logged = true;

    private final List<QuoteId> locked = new ArrayList<>();
    private final CurrentAgent agent = new CurrentAgent() {
        @Override
        public String id() {
            return "agent-a";
        }

        @Override
        public String name() {
            return "Agent A";
        }
    };
    private final PremiumRating rating = (type, value) -> new RatedPremium(
            Money.of("150.00"),
            new AppliedRating(BigDecimal.ONE, Money.of("1.00"), BigDecimal.ONE, Money.of("150.00"), false, true));

    /** As the database: who changes a quote and does not save it changes nothing that is stored. */
    private static Quote copy(Quote quote) {
        return Quote.restore(
                quote.id(),
                quote.request(),
                quote.premium(),
                quote.validUntil(),
                quote.createdBy(),
                quote.createdAt(),
                quote.reviewReasons(),
                quote.review().orElse(null),
                quote.policy().orElse(null));
    }

    private static Clock at(String instant) {
        return Clock.fixed(Instant.parse(instant), ZoneOffset.UTC);
    }

    private QuoteDetails create(String now) {
        var use = new CreateQuote(
                log, quotes, agent, () -> ID, rating, RULES, new ReviewRule(List.of()), at(now), MADRID);
        return use.create(
                new QuoteTerms("Night Shop", BusinessType.OFFICE, Money.of("10000.00"), LocalDate.parse("2026-12-24")));
    }

    @Test
    void R01_AC4_today_is_the_date_in_the_business_zone_and_now_has_microseconds() {
        QuoteDetails created = create("2026-12-23T23:30:00.123456789Z");

        assertThat(created.quote().id()).isEqualTo(new QuoteId(ID));
        assertThat(created.quote().validUntil()).isEqualTo(LocalDate.parse("2027-01-23"));
        assertThat(created.quote().createdAt()).isEqualTo(Instant.parse("2026-12-23T23:30:00.123456Z"));
        assertThat(created.quote().createdBy()).isEqualTo(new Agent("agent-a", "Agent A"));
        assertThat(created.status()).isEqualTo(QuoteStatus.READY);
        assertThat(stored.get(new QuoteId(ID))).usingRecursiveComparison().isEqualTo(created.quote());
    }

    @Test
    void R01_AC6_opens_a_quote_with_its_status_of_today() {
        create("2026-12-23T23:30:00Z");

        var details = new GetQuote(quotes, agent, at("2027-01-23T23:00:00Z"), MADRID).byId(ID);

        assertThat(details.status()).isEqualTo(QuoteStatus.EXPIRED);
    }

    @Test
    void R01_AC6_an_unknown_quote_is_not_found() {
        var use = new GetQuote(quotes, agent, at("2026-12-23T12:00:00Z"), MADRID);

        assertThatThrownBy(() -> use.byId(UUID.randomUUID())).isInstanceOfSatisfying(QuoteNotFound.class, violation -> {
            assertThat(violation.code()).isEqualTo("QUOTE_NOT_FOUND");
            assertThat(violation.kind()).isEqualTo(ViolationKind.NOT_FOUND);
            assertThat(violation.field()).isEmpty();
        });
    }

    @Test
    void R01_AC7_reference_data_comes_from_the_rating_the_rules_and_the_zone() {
        RatingReference reference = new RatingReference() {
            @Override
            public Map<BusinessType, BigDecimal> ratesPerThousand() {
                return Map.of(
                        BusinessType.WORKSHOP, new BigDecimal("4.50"),
                        BusinessType.OFFICE, new BigDecimal("1.20"),
                        BusinessType.RESTAURANT, new BigDecimal("3.40"),
                        BusinessType.RETAIL_SHOP, new BigDecimal("2.10"));
            }

            @Override
            public Money minInsuredValue() {
                return Money.of("10000.00");
            }

            @Override
            public Money maxInsuredValue() {
                return Money.of("2000000.00");
            }
        };

        ReferenceData data = new GetReferenceData(reference, RULES, MADRID).get();

        assertThat(data.businessTypes())
                .extracting(ReferenceData.TypeRate::type)
                .containsExactly(BusinessType.values());
        assertThat(data.businessTypes().getFirst().ratePerThousand()).isEqualTo(new BigDecimal("1.20"));
        assertThat(data.minInsuredValue()).isEqualTo(Money.of("10000.00"));
        assertThat(data.maxInsuredValue()).isEqualTo(Money.of("2000000.00"));
        assertThat(data.rules()).isEqualTo(RULES);
        assertThat(data.businessTimeZone()).isEqualTo(MADRID);
        assertThatThrownBy(() -> data.businessTypes().clear()).isInstanceOf(UnsupportedOperationException.class);
    }

    @Test
    void R02_AC1_a_conversion_locks_the_quote_saves_it_and_returns_its_values() {
        create("2026-12-23T23:30:00Z");
        UUID policyId = UUID.randomUUID();
        logged = false;

        ConvertedQuote converted =
                new ConvertQuote(quotes, at("2026-12-23T23:30:00Z"), MADRID).convert(ID, policyId, "NC-000001");

        assertThat(locked).containsExactly(new QuoteId(ID));
        assertThat(stored.get(new QuoteId(ID)).policy()).contains(new IssuedPolicy(policyId, "NC-000001"));
        assertThat(converted)
                .isEqualTo(new ConvertedQuote(
                        ID,
                        "Night Shop",
                        BusinessType.OFFICE,
                        Money.of("10000.00"),
                        LocalDate.parse("2026-12-24"),
                        rating.rate(BusinessType.OFFICE, Money.of("10000.00"))));
    }

    @Test
    void R02_AC2_an_unknown_quote_cannot_be_converted() {
        var use = new ConvertQuote(quotes, at("2026-12-23T12:00:00Z"), MADRID);

        assertThatThrownBy(() -> use.convert(UUID.randomUUID(), UUID.randomUUID(), "NC-000001"))
                .isInstanceOf(QuoteNotFound.class);
    }

    @Test
    void R07_AC4_a_review_locks_the_quote_and_saves_it_with_the_agent_and_the_time() {
        var waiting = new ReviewRule(List.of(new HighValueCondition(Money.of("1.00"))));
        new CreateQuote(log, quotes, agent, () -> ID, rating, RULES, waiting, at("2026-12-23T09:00:00Z"), MADRID)
                .create(new QuoteTerms(
                        "Big Shop", BusinessType.OFFICE, Money.of("10000.00"), LocalDate.parse("2026-12-24")));
        CurrentAgent other = new CurrentAgent() {
            @Override
            public String id() {
                return "agent-b";
            }

            @Override
            public String name() {
                return "Agent B";
            }
        };
        var use = new ReviewQuote(log, quotes, other, at("2026-12-23T23:30:00.123456789Z"), MADRID);

        QuoteDetails reviewed = use.review(ID, ReviewDecision.APPROVED, "Seen");

        assertThat(locked).containsExactly(new QuoteId(ID));
        assertThat(reviewed.status()).isEqualTo(QuoteStatus.READY);
        assertThat(reviewed.issueBy()).isEqualTo(LocalDate.parse("2026-12-24"));
        assertThat(reviewed.canReview()).isFalse();
        assertThat(stored.get(new QuoteId(ID)).review())
                .contains(new Review(
                        ReviewDecision.APPROVED,
                        "Seen",
                        new Agent("agent-b", "Agent B"),
                        Instant.parse("2026-12-23T23:30:00.123456Z")));
        assertThatThrownBy(() -> use.review(UUID.randomUUID(), ReviewDecision.APPROVED, "Seen"))
                .isInstanceOf(QuoteNotFound.class);
    }

    @Test
    void S31_AC4_creating_and_opening_say_who_can_review_and_the_last_day_to_issue() {
        var waiting = new ReviewRule(List.of(new HighValueCondition(Money.of("1.00"))));
        QuoteDetails created = new CreateQuote(
                        log, quotes, agent, () -> ID, rating, RULES, waiting, at("2026-12-23T09:00:00Z"), MADRID)
                .create(new QuoteTerms(
                        "Big Shop", BusinessType.OFFICE, Money.of("10000.00"), LocalDate.parse("2026-12-24")));
        CurrentAgent other = new CurrentAgent() {
            @Override
            public String id() {
                return "agent-b";
            }

            @Override
            public String name() {
                return "Agent B";
            }
        };

        QuoteDetails mine = new GetQuote(quotes, agent, at("2026-12-23T10:00:00Z"), MADRID).byId(ID);
        QuoteDetails theirs = new GetQuote(quotes, other, at("2026-12-23T10:00:00Z"), MADRID).byId(ID);

        assertThat(List.of(created.canReview(), mine.canReview(), theirs.canReview()))
                .containsExactly(false, false, true);
        assertThat(List.of(created.issueBy(), mine.issueBy(), theirs.issueBy()))
                .containsOnly(LocalDate.parse("2026-12-24"));
    }

    @Test
    void S15_AC1_creating_and_reviewing_report_the_quote() {
        var waiting = new ReviewRule(List.of(new HighValueCondition(Money.of("1.00"))));
        new CreateQuote(log, quotes, agent, () -> ID, rating, RULES, waiting, at("2026-12-23T09:00:00Z"), MADRID)
                .create(new QuoteTerms(
                        "Big Shop", BusinessType.OFFICE, Money.of("10000.00"), LocalDate.parse("2026-12-24")));
        var use = new ReviewQuote(log, quotes, agent, at("2026-12-23T10:00:00Z"), MADRID);

        assertThatThrownBy(() -> use.review(ID, ReviewDecision.APPROVED, "Seen"))
                .isInstanceOf(BusinessRuleViolation.class);

        assertThat(log.lines).containsExactly("CREATE_QUOTE " + ID, "REVIEW_QUOTE " + ID + " REVIEWER_IS_CREATOR");
    }

    @Test
    void R07_AC8_the_list_asks_with_the_date_in_the_business_zone() {
        var asked = new ArrayList<String>();
        QuoteListQuery query = (status, sort, direction, today, page, size) -> {
            asked.add(status + " " + today + " " + page + " " + size);
            return new QuotePage(List.of(), page, size, 41);
        };

        QuotePage page = new ListQuotes(query, at("2026-12-23T23:30:00Z"), MADRID)
                .list(QuoteStatus.EXPIRED, null, SortDirection.ASC, 2, 20);

        assertThat(asked).containsExactly("EXPIRED 2026-12-24 2 20");
        assertThat(page.totalPages()).isEqualTo(3);
    }

    @Test
    void S19_AC1_the_list_asks_the_query_for_the_order_of_the_request() {
        var asked = new ArrayList<String>();
        QuoteListQuery query = (status, sort, direction, today, page, size) -> {
            asked.add(sort + " " + direction);
            return new QuotePage(List.of(), page, size, 0);
        };
        var list = new ListQuotes(query, at("2026-12-23T23:30:00Z"), MADRID);

        list.list(null, QuoteSort.INSURED_VALUE, SortDirection.DESC, 0, 20);
        list.list(null, QuoteSort.START_DATE, SortDirection.ASC, 0, 20);

        assertThat(asked).containsExactly("INSURED_VALUE DESC", "START_DATE ASC");
    }
}
