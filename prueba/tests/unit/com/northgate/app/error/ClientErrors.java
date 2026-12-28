package com.northgate.app.error;

import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.stream.IntStream;
import org.springframework.http.MediaType;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.springframework.validation.beanvalidation.LocalValidatorFactoryBean;
import tools.jackson.core.json.JsonWriteFeature;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

/** What a client gets for a wrong request, with the real error answers in front of a controller of a test. */
public final class ClientErrors {

    /** Only ASCII: half a pair reaches the server as its escape, as from a client that does not repair it. */
    private static final JsonMapper JSON =
            JsonMapper.builder().enable(JsonWriteFeature.ESCAPE_NON_ASCII).build();

    private ClientErrors() {}

    public static MockMvc inFrontOf(Object controller) {
        var validator = new LocalValidatorFactoryBean();
        validator.afterPropertiesSet();
        return MockMvcBuilders.standaloneSetup(controller)
                .setControllerAdvice(new ProblemAdvice(validator))
                .build();
    }

    /** Each wrong field with its code, such as {@code comment TOO_LONG}. Empty: the request was accepted. */
    public static List<String> wrongFields(MockMvc mvc, String path, Object body) throws Exception {
        MockHttpServletResponse answer = mvc.perform(MockMvcRequestBuilders.post(path)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content(JSON.writeValueAsString(body)))
                .andReturn()
                .getResponse();
        if (answer.getStatus() == 200) {
            return List.of();
        }
        JsonNode problem = JSON.readTree(answer.getContentAsString(StandardCharsets.UTF_8));
        JsonNode errors = problem.path("errors");
        if (!problem.path("code").asString().equals("VALIDATION_FAILED") || errors.isEmpty()) {
            throw new AssertionError("Not an answer about fields: " + answer.getStatus() + " " + problem);
        }
        return IntStream.range(0, errors.size())
                .mapToObj(index -> errors.get(index).path("field").asString() + " "
                        + errors.get(index).path("code").asString())
                .toList();
    }
}
