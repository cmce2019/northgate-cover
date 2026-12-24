package com.northgate.policy.infrastructure.persistence.repository;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.northgate.app.NorthgateApplication;
import com.northgate.policy.application.port.IdempotencyRecord;
import com.northgate.policy.application.port.IdempotencyRepository;
import com.northgate.policy.application.port.PolicyNumbers;
import com.northgate.policy.domain.model.Agent;
import com.northgate.policy.domain.model.MovementId;
import com.northgate.policy.domain.model.Policy;
import com.northgate.policy.domain.model.PolicyId;
import com.northgate.policy.domain.model.PolicyNumber;
import com.northgate.policy.domain.model.PolicyVersion;
import com.northgate.policy.domain.repository.PolicyRepository;
import com.northgate.quoting.api.ConvertedQuote;
import com.northgate.rating.api.AppliedRating;
import com.northgate.rating.api.BusinessType;
import com.northgate.rating.api.RatedPremium;
import com.northgate.shared.Money;
import com.northgate.support.PostgresContainers;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.simple.JdbcClient;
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

    /** As the use case does it, and with the answer read in the same transaction. */
    private Policy cancel(PolicyId id, String date) {
        return transaction.execute(status -> {
            Policy locked = policies.findForUpdate(id).orElseThrow();
            locked.cancel(
                    LocalDate.parse(date),
                    "Shop closed",
                    new Agent("agent-a", "Agent A"),
                    NOW,
                    LocalDate.parse("2027-01-10"),
                    () -> new MovementId(UUID.randomUUID()));
            policies.save(locked);
            return policies.findById(id).orElseThrow();
        });
    }

    private long storedRevision(PolicyId id) {
        return database.sql("select version from policy where id = ?")
                .param(id.value())
                .query(Long.class)
                .single();
    }

    @Test
    void R04_AC1_a_cancellation_without_reversals_raises_the_revision_by_exactly_one() {
        Policy policy = policy(numbers.next(), UUID.randomUUID(), "Cancelled Shop");
        save(policy);

        Policy cancelled = cancel(policy.id(), "2027-09-14");

        assertThat(cancelled.revision()).isEqualTo(1);
        assertThat(storedRevision(policy.id())).isEqualTo(1);
        assertThat(cancelled.cancelledFrom()).contains(LocalDate.parse("2027-09-14"));
        assertThat(policies.findById(policy.id()).orElseThrow())
                .usingRecursiveComparison()
                .isEqualTo(cancelled);
    }

    @Test
    void R04_AC7_a_cancellation_with_two_reversals_raises_the_revision_by_one_and_only_marks_old_versions() {
        Policy policy = policy(numbers.next(), UUID.randomUUID(), "Reversed Shop");
        save(policy);
        change(policy.id(), "600000.00", "1386.00");
        change(policy.id(), "700000.00", "1617.00");
        List<Map<String, Object>> versions = rows("policy_version", policy.id());
        List<Map<String, Object>> movements = rows("premium_movement", policy.id());

        Policy cancelled = cancel(policy.id(), "2027-06-06");

        assertThat(cancelled.revision()).isEqualTo(3);
        assertThat(storedRevision(policy.id())).isEqualTo(3);
        assertThat(cancelled.versions()).extracting(PolicyVersion::reversed).containsExactly(false, true, true);
        assertThat(rows("premium_movement", policy.id()).subList(0, 3)).isEqualTo(movements);
        List<Map<String, Object>> after = rows("policy_version", policy.id());
        assertThat(after.getFirst()).isEqualTo(versions.getFirst());
        for (int reversed : new int[] {1, 2}) {
            var expected = new java.util.LinkedHashMap<>(versions.get(reversed));
            expected.put("reversed", true);
            expected.put("written_by", after.get(reversed).get("written_by"));
            assertThat(after.get(reversed)).isEqualTo(expected);
        }
        assertThat(policies.findById(policy.id()).orElseThrow())
                .usingRecursiveComparison()
                .isEqualTo(cancelled);
    }

    /** Also the rows of the previous version of the API, which keeps inserting during an update. */
    @Test
    void R04_AC7_a_version_stored_without_the_new_column_is_not_reversed() {
        Flyway.configure()
                .dataSource(DATABASE.getJdbcUrl(), DATABASE.getUsername(), DATABASE.getPassword())
                .schemas("before")
                .locations("classpath:db/migration")
                .target("202612240901")
                .load()
                .migrate();
        database.sql("""
                insert into before.policy values (gen_random_uuid(), 'NC-1', gen_random_uuid(), 'Old Shop',
                    'OFFICE', '2027-01-10', '2028-01-09', null, now(), 0)
                """).update();
        database.sql("""
                insert into before.policy_version
                    select gen_random_uuid(), id, 1, 1, 1, 1, 1, 1, 1, false, false, '2027-01-10' from before.policy
                """).update();

        Flyway.configure()
                .dataSource(DATABASE.getJdbcUrl(), DATABASE.getUsername(), DATABASE.getPassword())
                .schemas("before")
                .locations("classpath:db/migration")
                .load()
                .migrate();

        assertThat(database.sql("select reversed from before.policy_version")
                        .query(Boolean.class)
                        .list())
                .containsExactly(false);
    }

    private static void endorse(Policy policy, String value, String premium) {
        var applied = new AppliedRating(
                new BigDecimal("2.10"), Money.of("500000.00"), new BigDecimal("1.10"), Money.of("150.00"), true, false);
        policy.endorse(
                Money.of(value),
                LocalDate.parse("2027-06-24"),
                "New stock",
                new Agent("agent-a", "Agent A"),
                NOW,
                LocalDate.parse("2027-01-10"),
                () -> new MovementId(UUID.randomUUID()),
                (type, insured) -> new RatedPremium(Money.of(premium), applied));
    }

    /** As the use case does it: lock, change, save and read again, all in one transaction. */
    private Policy change(PolicyId id, String value, String premium) {
        return transaction.execute(status -> {
            Policy locked = policies.findForUpdate(id).orElseThrow();
            endorse(locked, value, premium);
            policies.save(locked);
            return policies.findById(id).orElseThrow();
        });
    }

    private List<Map<String, Object>> rows(String table, PolicyId id) {
        return database.sql("select *, xmin::text as written_by from " + table + " where policy_id = ? order by number")
                .param(id.value())
                .query()
                .listOfRows();
    }

    @Test
    void R03_AC4_each_change_of_a_stored_policy_raises_its_revision_by_exactly_one() {
        Policy policy = policy(numbers.next(), UUID.randomUUID(), "Changed Shop");
        save(policy);

        Policy first = change(policy.id(), "600000.00", "1386.00");
        Policy second = change(policy.id(), "700000.00", "1617.00");

        assertThat(first.revision()).isEqualTo(1);
        assertThat(second.revision()).isEqualTo(2);
        Policy stored = policies.findById(policy.id()).orElseThrow();
        assertThat(stored).usingRecursiveComparison().isEqualTo(second);
        assertThat(stored.versions()).extracting(PolicyVersion::number).containsExactly(1, 2, 3);
        assertThat(rows("premium_movement", policy.id()))
                .extracting(row -> row.get("number"))
                .containsExactly(1, 2, 3);
        assertThatThrownBy(() -> stored.versions().clear()).isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(() -> stored.movements().clear()).isInstanceOf(UnsupportedOperationException.class);
    }

    @Test
    void R03_AC1_a_change_does_not_write_the_stored_rows_again() {
        Policy policy = policy(numbers.next(), UUID.randomUUID(), "Untouched Shop");
        save(policy);
        List<Map<String, Object>> version = rows("policy_version", policy.id());
        List<Map<String, Object>> movement = rows("premium_movement", policy.id());

        change(policy.id(), "600000.00", "1386.00");

        assertThat(rows("policy_version", policy.id()).subList(0, 1)).isEqualTo(version);
        assertThat(rows("premium_movement", policy.id()).subList(0, 1)).isEqualTo(movement);
    }

    @Test
    void R03_AC4_a_locked_policy_cannot_be_locked_by_another_transaction() {
        Policy policy = policy(numbers.next(), UUID.randomUUID(), "Locked Shop");
        save(policy);

        transaction.executeWithoutResult(status -> {
            assertThat(policies.findForUpdate(policy.id())).isPresent();
            var other = CompletableFuture.supplyAsync(
                    () -> database.sql("select id from policy where id = ? for update skip locked")
                            .param(policy.id().value())
                            .query()
                            .listOfRows());
            assertThat(other.join()).isEmpty();
        });
        Optional<Policy> unknown =
                transaction.execute(status -> policies.findForUpdate(new PolicyId(UUID.randomUUID())));
        assertThat(unknown).isEmpty();
    }

    /** A trigger of columns fires when an update names one of them, also with the value that it had. */
    @Test
    void S16_AC2_an_update_of_a_policy_names_only_the_columns_that_the_backend_may_update() {
        Policy policy = policy(numbers.next(), UUID.randomUUID(), "Narrow Shop");
        save(policy);
        String others = database.sql("select string_agg(column_name, ', ') from information_schema.columns"
                        + " where table_schema = 'public' and table_name = 'policy'"
                        + " and column_name not in ('cancelled_from', 'version')")
                .query(String.class)
                .single();
        database.sql("create function reject_column() returns trigger language plpgsql as"
                        + " $$ begin raise exception 'the update names another column'; end $$")
                .update();
        database.sql("create trigger other_column before update of " + others
                        + " on policy for each row execute function reject_column()")
                .update();
        try {
            change(policy.id(), "600000.00", "1386.00");
            cancel(policy.id(), "2027-09-14");
        } finally {
            database.sql("drop function reject_column() cascade").update();
        }

        assertThat(storedRevision(policy.id())).isEqualTo(2);
    }

    @Test
    void R02_AC4_another_integrity_failure_is_not_a_duplicate_key() {
        assertThatThrownBy(() -> save(policy(numbers.next(), UUID.randomUUID(), null)))
                .isNotInstanceOf(DuplicateKeyException.class)
                .hasMessageContaining("business_name");
    }
}
