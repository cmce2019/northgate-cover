package com.northgate.policy.application.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.northgate.app.NorthgateApplication;
import com.northgate.policy.application.command.EndorsePolicyCommand;
import com.northgate.quoting.application.service.CreateQuote;
import com.northgate.quoting.domain.model.QuoteRequest;
import com.northgate.rating.api.BusinessType;
import com.northgate.shared.Money;
import com.northgate.support.LoggedInAgent;
import com.northgate.support.PostgresContainers;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.UUID;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.testcontainers.postgresql.PostgreSQLContainer;

@SpringBootTest(classes = NorthgateApplication.class, webEnvironment = WebEnvironment.MOCK)
@ExtendWith(LoggedInAgent.class)
class EndorsePolicyTransactionTest {

    private static final PostgreSQLContainer DATABASE = PostgresContainers.create();

    @Autowired
    private CreateQuote createQuote;

    @Autowired
    private IssuePolicy issuePolicy;

    @Autowired
    private EndorsePolicy endorsePolicy;

    @Autowired
    private JdbcClient database;

    @Autowired
    private ZoneId zone;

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

    private long number(String sql) {
        return database.sql(sql).query(Long.class).single();
    }

    @Test
    void R03_AC1_a_failure_while_saving_the_key_leaves_no_version_or_movement() {
        LocalDate today = LocalDate.now(zone);
        var request = new QuoteRequest("Atomic Shop", BusinessType.OFFICE, Money.of("10000.00"), today);
        UUID quote = createQuote.create(request).quote().id().value();
        UUID policy = issuePolicy
                .issue(UUID.randomUUID(), quote)
                .details()
                .policy()
                .id()
                .value();
        database.sql("alter table idempotency_record add constraint no_new_key check (false) not valid")
                .update();
        var command = new EndorsePolicyCommand(policy, Money.of("20000.00"), today, "More stock", UUID.randomUUID(), 0);

        assertThatThrownBy(() -> endorsePolicy.endorse(command)).hasMessageContaining("no_new_key");

        assertThat(number("select count(*) from policy_version")).isEqualTo(1);
        assertThat(number("select count(*) from premium_movement")).isEqualTo(1);
        assertThat(number("select version from policy")).isZero();
    }
}
