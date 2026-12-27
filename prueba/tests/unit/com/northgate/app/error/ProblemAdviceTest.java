package com.northgate.app.error;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import ch.qos.logback.classic.Level;
import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.io.EOFException;
import java.io.IOException;
import java.net.ConnectException;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.TimeoutException;
import org.hibernate.TransactionException;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.slf4j.LoggerFactory;
import org.springframework.boot.test.system.CapturedOutput;
import org.springframework.boot.test.system.OutputCaptureExtension;
import org.springframework.dao.CannotAcquireLockException;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.UncategorizedDataAccessException;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.validation.beanvalidation.LocalValidatorFactoryBean;
import org.springframework.web.accept.InvalidApiVersionException;
import org.springframework.web.accept.NotAcceptableApiVersionException;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

@ExtendWith(OutputCaptureExtension.class)
class ProblemAdviceTest {

    enum Colour {
        RED
    }

    record Line(Colour colour) {}

    record Order(List<Line> lines) {}

    static final class Violation extends BusinessRuleViolation {
        Violation() {
            super("REVIEWER_IS_CREATOR", ViolationKind.RULE, "Another agent must review.", "decision", Map.of());
        }
    }

    @RestController
    static class Failing {
        /** As the path of an address with an encoded version, such as {@code /api/%761}. */
        @GetMapping("/unreadable-version")
        void unreadableVersion() {
            throw new InvalidApiVersionException("%761");
        }

        /** As an endpoint that one of two supported versions does not have. */
        @GetMapping("/missing-version")
        void missingVersion() {
            throw new NotAcceptableApiVersionException("2");
        }

        @GetMapping("/violation")
        void violation() {
            throw new Violation();
        }

        @PostMapping("/orders")
        void order(@RequestBody Order order) {}

        @PostMapping("/keyed")
        void keyed(@RequestHeader("Idempotency-Key") UUID key) {}

        @PostMapping("/matched")
        void matched(@RequestHeader("If-Match") String revision) {}

        @GetMapping("/locked")
        void locked() {
            throw new CannotAcquireLockException("canceling statement due to lock timeout");
        }

        @GetMapping("/no-place")
        void noPlace() {
            throw new NoPlaceForSave();
        }

        @GetMapping("/no-transaction")
        void noTransaction() {
            throw new CannotCreateTransactionException("Could not open a connection");
        }

        @GetMapping("/no-resource")
        void noResource() {
            throw new DataAccessResourceFailureException("Connection is closed");
        }

        @GetMapping("/reason-below")
        void reasonBelow() {
            throw new DataAccessResourceFailureException(
                    "Could not execute",
                    new IOException("An I/O error occurred while sending to the backend.", new EOFException()));
        }

        @GetMapping("/reason-only-below")
        void reasonOnlyBelow() {
            throw new CannotCreateTransactionException(null, new ConnectException("Connection refused"));
        }

        @GetMapping("/no-reason")
        void noReason() {
            throw new DataAccessResourceFailureException(" ", new TimeoutException());
        }

        @GetMapping("/lost")
        void lost() {
            throw new UncategorizedDataAccessException("lost", new TransactionException("Unable to roll back")) {};
        }

        @GetMapping("/raised")
        void raised() {
            throw new UncategorizedDataAccessException("raised", new IllegalStateException("raised by a trigger")) {};
        }

        @GetMapping("/headed")
        void headed(@RequestHeader("Other") String other) {}
    }

    private final MockMvc mvc = MockMvcBuilders.standaloneSetup(new Failing())
            .setControllerAdvice(new ProblemAdvice(validator()))
            .build();

    private static LocalValidatorFactoryBean validator() {
        var validator = new LocalValidatorFactoryBean();
        validator.afterPropertiesSet();
        return validator;
    }

    /**
     * The events of every logger, not the text on the console: a test that starts the application before this one, in
     * the same JVM, leaves the console in JSON.
     */
    private final Logger root = (Logger) LoggerFactory.getLogger(org.slf4j.Logger.ROOT_LOGGER_NAME);

    private final ListAppender<ILoggingEvent> logged = new ListAppender<>();

    @BeforeEach
    void capture() {
        logged.start();
        root.addAppender(logged);
    }

    @AfterEach
    void release() {
        root.detachAppender(logged);
    }

    @Test
    void NFR2_AC1_a_field_of_a_rule_that_is_not_about_a_range_has_an_invalid_value() throws Exception {
        mvc.perform(get("/violation"))
                .andExpect(status().is(422))
                .andExpect(jsonPath("$.errors[0].field").value("decision"))
                .andExpect(jsonPath("$.errors[0].code").value("INVALID_VALUE"))
                .andExpect(jsonPath("$.errors[0].message").value("Another agent must review."));
    }

    @Test
    void NFR2_AC2_a_value_deep_in_the_body_is_named_with_its_path() throws Exception {
        mvc.perform(post("/orders")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"lines\":[{\"colour\":\"RED\"},{\"colour\":\"BLUE\"}]}"))
                .andExpect(status().is(400))
                .andExpect(jsonPath("$.code").value("VALIDATION_FAILED"))
                .andExpect(jsonPath("$.errors[0].field").value("lines[1].colour"));
    }

    @Test
    void R02_AC4_a_missing_or_empty_key_is_required() throws Exception {
        mvc.perform(post("/keyed"))
                .andExpect(status().is(400))
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_KEY_REQUIRED"));
        mvc.perform(post("/keyed").header("Idempotency-Key", ""))
                .andExpect(status().is(400))
                .andExpect(jsonPath("$.code").value("IDEMPOTENCY_KEY_REQUIRED"));
    }

    @Test
    void R03_AC4_a_missing_if_match_is_a_missing_precondition() throws Exception {
        mvc.perform(post("/matched"))
                .andExpect(status().is(428))
                .andExpect(jsonPath("$.code").value("IF_MATCH_REQUIRED"));
    }

    @Test
    void S13_AC2_a_lock_that_is_not_free_in_time_is_a_concurrent_change() throws Exception {
        mvc.perform(get("/locked"))
                .andExpect(status().is(409))
                .andExpect(jsonPath("$.code").value("CONCURRENT_CHANGE"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"/no-place", "/no-transaction", "/no-resource", "/lost"})
    void S13_AC4_S13_AC5_S13_AC6_a_wait_that_ends_is_service_unavailable(String path, CapturedOutput output)
            throws Exception {
        mvc.perform(get(path))
                .andExpect(status().is(503))
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value("SERVICE_UNAVAILABLE"));

        assertThat(logged.list.stream().filter(event -> event.getLevel() == Level.WARN))
                .hasSize(1);
        assertThat(logged.list)
                .extracting(ILoggingEvent::getThrowableProxy)
                .as("stack traces")
                .containsOnlyNulls();
        // A trace that is printed without the logger.
        assertThat(output.getAll()).doesNotContain("\tat ");
    }

    @ParameterizedTest
    @CsvSource(
            delimiter = '|',
            value = {
                "/reason-below | org.springframework.dao.DataAccessResourceFailureException"
                        + " | java.io.IOException: An I/O error occurred while sending to the backend.",
                "/reason-only-below | org.springframework.transaction.CannotCreateTransactionException"
                        + " | java.net.ConnectException: Connection refused",
                "/no-place | com.northgate.app.error.NoPlaceForSave | com.northgate.app.error.NoPlaceForSave: No place for a save",
                "/no-reason | org.springframework.dao.DataAccessResourceFailureException | java.util.concurrent.TimeoutException"
            })
    void S09_AC7_the_log_says_what_was_not_available_and_why(String path, String what, String why) throws Exception {
        mvc.perform(get(path)).andExpect(status().is(503));

        assertThat(logged.list.stream().filter(event -> event.getLevel() == Level.WARN))
                .singleElement()
                .satisfies(warning -> {
                    assertThat(warning.getFormattedMessage()).isEqualTo("Service unavailable (" + what + "): " + why);
                    assertThat(warning.getThrowableProxy()).as("stack trace").isNull();
                });
    }

    @Test
    void S13_AC4_an_error_that_the_database_raises_stays_an_internal_error() throws Exception {
        mvc.perform(get("/raised"))
                .andExpect(status().is(500))
                .andExpect(jsonPath("$.code").value("INTERNAL_ERROR"));
    }

    @ParameterizedTest
    @ValueSource(strings = {"/unreadable-version", "/missing-version"})
    void S36_AC4_a_version_that_the_framework_refuses_is_not_found(String path) throws Exception {
        mvc.perform(get(path))
                .andExpect(status().is(404))
                .andExpect(content().contentType(MediaType.APPLICATION_PROBLEM_JSON))
                .andExpect(jsonPath("$.code").value("NOT_FOUND"));
    }

    @Test
    void NFR2_AC2_another_missing_header_is_a_request_that_cannot_be_read() throws Exception {
        mvc.perform(get("/headed"))
                .andExpect(status().is(400))
                .andExpect(jsonPath("$.code").value("MALFORMED_REQUEST"));
    }
}
