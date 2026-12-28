package com.northgate.policy.jpa;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.northgate.app.NorthgateApplication;
import com.northgate.policy.model.Agent;
import com.northgate.policy.model.MovementId;
import com.northgate.policy.model.Policy;
import com.northgate.policy.model.PolicyId;
import com.northgate.policy.model.PolicyStatus;
import com.northgate.policy.port.PolicyNumbers;
import com.northgate.policy.port.PolicySearchQuery;
import com.northgate.policy.port.PolicySort;
import com.northgate.policy.port.SortDirection;
import com.northgate.policy.repository.PolicyRepository;
import com.northgate.policy.result.PolicySummary;
import com.northgate.quoting.contract.ConvertedQuote;
import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.Money;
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
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.postgresql.PostgreSQLContainer;

@SpringBootTest(classes = NorthgateApplication.class, webEnvironment = WebEnvironment.MOCK)
class PolicySearchTest {

    private static final PostgreSQLContainer DATABASE = PostgresContainers.create();
    private static final Agent AGENT = new Agent("agent-a", "Agent A");
    private static final Instant NOW = Instant.parse("2026-12-23T09:15:30Z");

    @Autowired
    private PolicySearchQuery search;

    @Autowired
    private PolicyRepository policies;

    @Autowired
    private PolicyNumbers numbers;

    @Autowired
    private TransactionTemplate transaction;

    @Autowired
    private JdbcClient database;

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

    @Test
    void R06_AC2_the_query_of_each_status_agrees_with_the_policy_around_the_end_of_its_term() {
        Policy plain = stored("Compare Plain", "2026-12-23");
        Policy cancelled = stored("Compare Cancelled", "2026-12-23");
        Policy later = stored("Compare Later", "2027-01-10");
        cancel(cancelled.id(), "2027-06-06");
        List<Policy> all = List.of(plain, cancelled, later).stream()
                .map(policy -> policies.findById(policy.id()).orElseThrow())
                .toList();

        for (String day : List.of(
                "2026-12-23",
                "2027-06-05",
                "2027-06-06",
                "2027-12-21",
                "2027-12-22",
                "2027-12-23",
                "2028-01-09",
                "2028-01-10")) {
            LocalDate today = LocalDate.parse(day);
            for (PolicyStatus status : PolicyStatus.values()) {
                List<PolicyId> expected = all.stream()
                        .filter(policy -> policy.status(today) == status)
                        .map(Policy::id)
                        .toList();
                List<PolicySummary> found = search.find("compare", status, null, SortDirection.ASC, today, 0, 20)
                        .items();
                assertThat(found)
                        .as("%s on %s", status, day)
                        .extracting(PolicySummary::id)
                        .containsExactlyInAnyOrderElementsOf(expected);
                assertThat(found).allMatch(row -> row.status() == status);
            }
        }
    }

    @Test
    void R06_AC3_the_rows_of_a_page_cannot_be_changed() {
        stored("Fixed Rows", "2026-12-23");

        var items = search.find("fixed rows", null, null, SortDirection.ASC, LocalDate.parse("2026-12-23"), 0, 20)
                .items();

        assertThat(items).hasSize(1);
        assertThatThrownBy(items::clear).isInstanceOf(UnsupportedOperationException.class);
    }

    /** Each column has its own order of the three policies, and the numbers are in the order of their creation. */
    @Test
    void S19_AC1_each_order_sorts_by_its_column_and_backwards_the_other_way() {
        Policy first = stored("Sorted beta", "2026-12-27");
        Policy second = stored("Sorted Gamma", "2026-12-25");
        Policy third = stored("Sorted alpha", "2026-12-26");
        // The end of a term follows from its start: here it does not, so that the two have their own order.
        database.sql("update policy set term_end = date '2027-01-01' where id = ?")
                .param(first.id().value())
                .update();

        assertOrder(PolicySort.NUMBER, first, second, third);
        assertOrder(PolicySort.BUSINESS_NAME, third, first, second);
        assertOrder(PolicySort.TERM_START, second, third, first);
        assertOrder(PolicySort.TERM_END, first, second, third);
    }

    private void assertOrder(PolicySort sort, Policy... ascending) {
        List<PolicyId> expected = Arrays.stream(ascending).map(Policy::id).toList();
        assertThat(ids(sort, SortDirection.ASC)).as("%s ASC", sort).isEqualTo(expected);
        assertThat(ids(sort, SortDirection.DESC)).as("%s DESC", sort).isEqualTo(expected.reversed());
    }

    private List<PolicyId> ids(PolicySort sort, SortDirection direction) {
        return search.find("sorted", null, sort, direction, LocalDate.parse("2026-12-23"), 0, 20).items().stream()
                .map(PolicySummary::id)
                .toList();
    }

    @Test
    void R06_AC1_one_trigram_index_covers_the_name_and_the_number() {
        String definition = database.sql("select indexdef from pg_indexes where indexname = 'policy_search_idx'")
                .query(String.class)
                .single();

        assertThat(definition).contains("USING gin (business_name gin_trgm_ops, number gin_trgm_ops)");
    }

    private Policy stored(String name, String start) {
        var rating = new AppliedRating(
                new BigDecimal("2.10"), Money.of("500000.00"), new BigDecimal("1.10"), Money.of("150.00"), true, false);
        var quote = new ConvertedQuote(
                UUID.randomUUID(),
                name,
                BusinessType.RETAIL_SHOP,
                Money.of("300000.00"),
                LocalDate.parse(start),
                new RatedPremium(Money.of("630.00"), rating));
        Policy policy = Policy.issueFrom(
                new PolicyId(UUID.randomUUID()),
                numbers.next(),
                quote,
                AGENT,
                NOW,
                () -> new MovementId(UUID.randomUUID()));
        transaction.executeWithoutResult(status -> policies.save(policy));
        return policy;
    }

    private void cancel(PolicyId id, String date) {
        transaction.executeWithoutResult(status -> {
            Policy locked = policies.findForUpdate(id).orElseThrow();
            locked.cancel(
                    LocalDate.parse(date),
                    "Shop closed",
                    AGENT,
                    NOW,
                    LocalDate.parse("2026-12-23"),
                    () -> new MovementId(UUID.randomUUID()));
            policies.save(locked);
        });
    }
}
