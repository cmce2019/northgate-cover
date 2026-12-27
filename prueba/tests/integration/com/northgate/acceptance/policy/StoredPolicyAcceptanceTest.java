package com.northgate.acceptance.policy;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.acceptance.EveryValue;
import com.northgate.acceptance.Postgres;
import com.northgate.app.NorthgateApplication;
import com.northgate.policy.model.Agent;
import com.northgate.policy.model.MovementId;
import com.northgate.policy.model.MovementType;
import com.northgate.policy.model.Policy;
import com.northgate.policy.model.PolicyId;
import com.northgate.policy.model.PolicyNumber;
import com.northgate.policy.model.PolicyVersion;
import com.northgate.policy.model.PremiumMovement;
import com.northgate.policy.model.Term;
import com.northgate.policy.repository.PolicyRepository;
import com.northgate.rating.contract.AppliedRating;
import com.northgate.rating.contract.BusinessType;
import com.northgate.rating.contract.RatedPremium;
import com.northgate.shared.Money;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.postgresql.PostgreSQLContainer;

/**
 * A field that a mapper forgets is found here. The values belong to no real policy: each one is different, and restoring checks no rule.
 * It always compares with what was saved. Two reads would both lack the field.
 */
@SpringBootTest(classes = NorthgateApplication.class, webEnvironment = WebEnvironment.MOCK)
class StoredPolicyAcceptanceTest {

    private static final PostgreSQLContainer DATABASE = Postgres.create();

    @Autowired
    PolicyRepository policies;

    @Autowired
    TransactionTemplate transaction;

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

    private static PolicyVersion version(int number, String value, String premium, boolean loading, boolean minimum, String from,
            boolean reversed) {
        // The version number makes the values of the rating different too.
        var applied = new AppliedRating(new BigDecimal("2.1" + number), Money.of("50000" + number + ".00"),
                new BigDecimal("1.1" + number), Money.of("15" + number + ".00"), loading, minimum);
        return new PolicyVersion(number, Money.of(value), new RatedPremium(Money.of(premium), applied), LocalDate.parse(from), reversed);
    }

    private static PremiumMovement movement(int number, MovementType type, String date, String amount) {
        return new PremiumMovement(new MovementId(UUID.randomUUID()), type, LocalDate.parse(date), Money.of(amount), "Reason " + number,
                new Agent("agent-" + number, "Agent " + number), Instant.parse("2026-12-23T09:15:3" + number + ".123456Z"));
    }

    private static Policy.Header header(String number) {
        return new Policy.Header(new PolicyId(UUID.randomUUID()), new PolicyNumber(number), UUID.randomUUID(), "Stored Workshop",
                BusinessType.WORKSHOP, new Term(LocalDate.parse("2027-01-10"), LocalDate.parse("2028-01-09")),
                Instant.parse("2026-12-22T08:14:29.654321Z"));
    }

    private static List<PolicyVersion> versions(boolean... reversed) {
        return List.of(
                version(1, "300000.00", "630.00", false, true, "2027-01-11", reversed[0]),
                version(2, "600000.00", "1386.00", true, false, "2027-06-24", reversed[1]),
                version(3, "700000.00", "1617.00", true, true, "2027-07-25", reversed[2]));
    }

    private static List<PremiumMovement> movements() {
        return List.of(
                movement(1, MovementType.ISSUE, "2027-01-12", "630.01"),
                movement(2, MovementType.ENDORSEMENT, "2027-06-26", "376.96"),
                movement(3, MovementType.CANCELLATION, "2027-09-14", "-172.60"));
    }

    /** Only a new change needs a reason (S40_AC1). {@code number} makes the number of the policy another one. */
    @ParameterizedTest
    @CsvSource({"NC-900003, ''", "NC-900004, '  '"})
    void S40_AC1_a_stored_movement_with_an_empty_reason_is_read_as_it_was_saved(String number, String reason) {
        PremiumMovement endorsement = movements().get(1);
        var withoutReason = new PremiumMovement(endorsement.id(), endorsement.type(), endorsement.effectiveDate(), endorsement.amount(),
                reason, endorsement.recordedBy(), endorsement.recordedAt());
        Policy policy = Policy.restore(header(number), null, versions(false, false, false).subList(0, 2),
                List.of(movements().getFirst(), withoutReason), 0);

        save(policy);

        assertStored(policy);
        Policy read = transaction.execute(status -> policies.findById(policy.id()).orElseThrow());
        assertThat(read.movements()).extracting(PremiumMovement::reason).containsExactly("Reason 1", reason);
    }

    private void save(Policy policy) {
        transaction.executeWithoutResult(status -> policies.save(policy));
    }

    /** The two ways to read a policy: one statement for all, and three after the lock. */
    private void assertStored(Policy expected) {
        Policy read = transaction.execute(status -> policies.findById(expected.id()).orElseThrow());
        assertThat(read).usingRecursiveComparison().isEqualTo(expected);
        Policy locked = transaction.execute(status -> policies.findForUpdate(expected.id()).orElseThrow());
        assertThat(locked).usingRecursiveComparison().isEqualTo(expected);
    }

    @Test
    void S37_AC6_a_new_policy_with_every_value_is_read_as_it_was_saved() {
        Policy policy = Policy.restore(header("NC-900001"), LocalDate.parse("2027-10-15"), versions(false, true, false), movements(), 0);
        EveryValue.isSetIn(policy);

        save(policy);

        assertStored(policy);
    }

    /** A stored policy is written by other lines than a new one. Everything that can change later changes here. */
    @Test
    void S37_AC6_a_stored_policy_that_changes_is_read_as_it_was_saved_with_the_next_revision() {
        Policy.Header header = header("NC-900002");
        List<PolicyVersion> versions = versions(false, true, true);
        List<PremiumMovement> movements = movements();
        Policy first = Policy.restore(header, null, List.of(versions(false, false, false).getFirst(), versions(false, false, false).get(1)),
                movements.subList(0, 2), 0);
        save(first);
        assertStored(first);
        Policy changed = Policy.restore(header, LocalDate.parse("2027-10-16"), versions, movements, 1);
        EveryValue.isSetIn(changed);

        save(changed);

        assertStored(changed);
    }
}
