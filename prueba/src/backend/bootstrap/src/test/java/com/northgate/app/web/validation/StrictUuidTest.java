package com.northgate.app.web.validation;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.northgate.app.NorthgateApplication;
import com.northgate.quoting.application.service.CreateQuote;
import com.northgate.quoting.domain.model.QuoteRequest;
import com.northgate.rating.api.BusinessType;
import com.northgate.shared.Money;
import com.northgate.support.LoggedInAgent;
import com.northgate.support.PostgresContainers;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Locale;
import java.util.UUID;
import org.junit.jupiter.api.AfterAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.SpringBootTest.WebEnvironment;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.web.context.WebApplicationContext;
import org.testcontainers.postgresql.PostgreSQLContainer;

/** A UUID of a request has one form only: {@code UUID.fromString} and Jackson read many more. */
@SpringBootTest(classes = NorthgateApplication.class, webEnvironment = WebEnvironment.MOCK)
@ExtendWith(LoggedInAgent.class)
class StrictUuidTest {

    private static final PostgreSQLContainer DATABASE = PostgresContainers.create();

    @Autowired
    private WebApplicationContext context;

    @Autowired
    private CreateQuote createQuote;

    @Autowired
    private JdbcClient database;

    @Autowired
    private ZoneId zone;

    private MockMvc mvc;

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

    @BeforeEach
    void client() {
        mvc = MockMvcBuilders.webAppContextSetup(context).build();
    }

    @ParameterizedTest
    @ValueSource(strings = {"1-1-1-1-1", "100000002-2-2-2-2", "00000000-0000-0000-0000-0000000000001"})
    void R02_AC4_rejects_a_key_that_is_not_a_uuid_and_issues_nothing(String key) throws Exception {
        long policies = policies();

        invalid(issue(key, "\"" + quote() + "\""), "Idempotency-Key");

        assertThat(policies()).isEqualTo(policies);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "\"AAAAAAAAAAAAAAAAAAAAAA==\"",
                "\"1-1-1-1-1\"",
                "\"100000002-2-2-2-2\"",
                "\" 00000000-0000-0000-0000-000000000001\"",
                "5",
                "{}",
                "[]"
            })
    void R02_AC4_rejects_a_quote_id_that_is_not_a_uuid(String quoteId) throws Exception {
        invalid(issue(UUID.randomUUID().toString(), quoteId), "quoteId");
    }

    @Test
    void R02_AC4_accepts_upper_case_digits_in_the_key_and_the_quote_id() throws Exception {
        issue(upperCase(UUID.randomUUID()), "\"" + upperCase(quote()) + "\"").andExpect(status().isCreated());
    }

    @Test
    void R02_AC4_still_takes_an_empty_key_as_missing_and_an_empty_quote_id_as_required() throws Exception {
        issue(" ", "\"" + quote() + "\"").andExpect(jsonPath("$.code").value("IDEMPOTENCY_KEY_REQUIRED"));
        issue(UUID.randomUUID().toString(), "\"\"")
                .andExpect(jsonPath("$.errors[0].field").value("quoteId"))
                .andExpect(jsonPath("$.errors[0].code").value("REQUIRED"));
    }

    @Test
    void R02_AC1_reads_no_other_form_of_a_uuid_in_a_path() throws Exception {
        invalid(mvc.perform(get("/api/v1/policies/1-1-1-1-1")), "policyId");
        invalid(mvc.perform(get("/api/v1/quotes/1-1-1-1-1")), "quoteId");
    }

    private ResultActions issue(String key, String quoteId) throws Exception {
        return mvc.perform(post("/api/v1/policies")
                .header("Idempotency-Key", key)
                .contentType(MediaType.APPLICATION_JSON)
                .content("{\"quoteId\": " + quoteId + "}"));
    }

    private static void invalid(ResultActions answer, String field) throws Exception {
        answer.andExpect(status().isBadRequest())
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors.length()").value(1))
                .andExpect(jsonPath("$.errors[0].field").value(field))
                .andExpect(jsonPath("$.errors[0].code").value("INVALID_VALUE"));
    }

    private UUID quote() {
        var request = new QuoteRequest("Strict Shop", BusinessType.OFFICE, Money.of("10000.00"), LocalDate.now(zone));
        return createQuote.create(request).quote().id().value();
    }

    private long policies() {
        return database.sql("select count(*) from policy").query(Long.class).single();
    }

    private static String upperCase(UUID id) {
        return id.toString().toUpperCase(Locale.ROOT);
    }
}
