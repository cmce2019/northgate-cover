package com.northgate.policy.application.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.northgate.app.NorthgateApplication;
import com.northgate.quoting.application.service.CreateQuote;
import com.northgate.quoting.application.service.GetQuote;
import com.northgate.quoting.domain.model.QuoteRequest;
import com.northgate.quoting.domain.model.QuoteStatus;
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
class IssuePolicyTransactionTest {

    private static final PostgreSQLContainer DATABASE = PostgresContainers.create();

    @Autowired
    private IssuePolicy issuePolicy;

    @Autowired
    private CreateQuote createQuote;

    @Autowired
    private GetQuote getQuote;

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

    @Test
    void R02_AC4_a_failure_while_saving_the_key_leaves_the_quote_ready_and_no_policy() {
        var request = new QuoteRequest("Atomic Shop", BusinessType.OFFICE, Money.of("10000.00"), LocalDate.now(zone));
        UUID quote = createQuote.create(request).quote().id().value();
        database.sql("alter table idempotency_record add constraint no_key check (false)")
                .update();

        assertThatThrownBy(() -> issuePolicy.issue(UUID.randomUUID(), quote)).hasMessageContaining("no_key");

        assertThat(getQuote.byId(quote).status()).isEqualTo(QuoteStatus.READY);
        assertThat(database.sql("select count(*) from policy").query(Long.class).single())
                .isZero();
        assertThat(database.sql("select count(*) from premium_movement")
                        .query(Long.class)
                        .single())
                .isZero();
    }
}
