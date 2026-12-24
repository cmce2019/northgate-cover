package com.northgate.policy.infrastructure.persistence;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.northgate.app.NorthgateApplication;
import com.northgate.policy.application.IdempotencyRecord;
import com.northgate.policy.application.IdempotencyRepository;
import com.northgate.policy.application.PolicyNumbers;
import com.northgate.policy.domain.Agent;
import com.northgate.policy.domain.MovementId;
import com.northgate.policy.domain.Policy;
import com.northgate.policy.domain.PolicyId;
import com.northgate.policy.domain.PolicyNumber;
import com.northgate.policy.domain.PolicyRepository;
import com.northgate.quoting.api.ConvertedQuote;
import com.northgate.rating.api.AppliedRating;
import com.northgate.rating.api.BusinessType;
import com.northgate.rating.api.RatedPremium;
import com.northgate.shared.Money;
import com.northgate.support.PostgresContainers;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.postgresql.PostgreSQLContainer;

@SpringBootTest(classes = NorthgateApplication.class, webEnvironment = WebEnvironment.MOCK)
class PolicyPersistenceTest {

    private static final PostgreSQLContainer DATABASE = PostgresContainers.create();
    private static final Instant NOW = Instant.parse("2026-12-23T09:15:30.123456Z");

    @Autowired
    private PolicyRepository policies;

    @Autowired
    private IdempotencyRepository keys;

    @Autowired
    private PolicyNumbers numbers;

    @Autowired
    private TransactionTemplate transaction;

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

    private static Policy policy(PolicyNumber number, UUID quoteId, String name) {
        var rating = new AppliedRating(
                new BigDecimal("2.10"), Money.of("500000.00"), new BigDecimal("1.10"), Money.of("150.00"), true, false);
        var quote = new ConvertedQuote(
                quoteId,
                name,
                BusinessType.RETAIL_SHOP,
                Money.of("300000.00"),
                LocalDate.parse("2027-01-10"),
                new RatedPremium(Money.of("630.00"), rating));
        return Policy.issueFrom(
                new PolicyId(UUID.randomUUID()),
                number,
                quote,
                new Agent("agent-a", "Agent A"),
                NOW,
                () -> new MovementId(UUID.randomUUID()));
    }

    private void save(Policy policy) {
        transaction.executeWithoutResult(status -> policies.save(policy));
    }

    private void save(IdempotencyRecord record) {
        transaction.executeWithoutResult(status -> keys.save(record));
    }

    @Test
    void R02_AC1_a_stored_policy_is_read_with_the_same_values() {
        Policy policy = policy(numbers.next(), UUID.randomUUID(), "Stored Shop");

        save(policy);

        Policy stored = policies.findById(policy.id()).orElseThrow();
        assertThat(stored).usingRecursiveComparison().isEqualTo(policy);
        assertThat(policies.findById(new PolicyId(UUID.randomUUID()))).isEmpty();
    }

    @Test
    void R02_AC1_each_number_is_new() {
        PolicyNumber first = numbers.next();

        assertThat(numbers.next()).isNotEqualTo(first);
        assertThat(first.value()).matches("NC-\\d{6}");
    }

    @Test
    void R02_AC3_a_second_policy_of_a_quote_or_with_a_number_is_a_duplicate_key() {
        Policy first = policy(numbers.next(), UUID.randomUUID(), "Once Shop");
        save(first);

        assertThatThrownBy(() -> save(policy(numbers.next(), first.quoteId(), "Once Shop")))
                .isInstanceOf(DuplicateKeyException.class);
        assertThatThrownBy(() -> save(policy(first.number(), UUID.randomUUID(), "Once Shop")))
                .isInstanceOf(DuplicateKeyException.class);
    }

    @Test
    void R02_AC4_a_key_is_stored_once_for_each_agent() {
        Policy policy = policy(numbers.next(), UUID.randomUUID(), "Key Shop");
        save(policy);
        var record =
                new IdempotencyRecord("agent-a", UUID.randomUUID(), "ISSUE_POLICY", "0".repeat(64), policy.id(), NOW);

        save(record);
        save(new IdempotencyRecord("agent-b", record.key(), "ISSUE_POLICY", "1".repeat(64), policy.id(), NOW));

        assertThat(keys.find("agent-a", record.key())).contains(record);
        assertThat(keys.find("agent-a", UUID.randomUUID())).isEmpty();
        assertThatThrownBy(() -> save(record)).isInstanceOf(DuplicateKeyException.class);
    }

    @Test
    void R02_AC4_another_integrity_failure_is_not_a_duplicate_key() {
        assertThatThrownBy(() -> save(policy(numbers.next(), UUID.randomUUID(), null)))
                .isNotInstanceOf(DuplicateKeyException.class)
                .hasMessageContaining("business_name");
    }
}
