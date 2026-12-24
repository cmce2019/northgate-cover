package com.northgate.app.error;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.Test;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.validation.beanvalidation.LocalValidatorFactoryBean;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RestController;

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
    void NFR2_AC2_another_missing_header_is_a_request_that_cannot_be_read() throws Exception {
        mvc.perform(get("/headed"))
                .andExpect(status().is(400))
                .andExpect(jsonPath("$.code").value("MALFORMED_REQUEST"));
    }
}
