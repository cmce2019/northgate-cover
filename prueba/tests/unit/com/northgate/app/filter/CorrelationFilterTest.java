package com.northgate.app.filter;

import static org.assertj.core.api.Assertions.assertThat;

import jakarta.servlet.http.HttpServletResponse;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.NullAndEmptySource;
import org.junit.jupiter.params.provider.ValueSource;
import org.slf4j.MDC;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class CorrelationFilterTest {
    /** 64 characters. */
    private static final String LONGEST_ACCEPTED = "abcdefghijABCDEFGHIJ0123456789--abcdefghijABCDEFGHIJ0123456789--";

    private final MockHttpServletResponse response = new MockHttpServletResponse();
    private final AtomicReference<String> logged = new AtomicReference<>();

    private interface Answer {
        void write(HttpServletResponse response);
    }

    /** Sends a request with this identifier, and gives the one of the response. */
    private String send(String sent, Answer answer) throws Exception {
        var request = new MockHttpServletRequest("GET", "/api/v1/quotes");
        if (sent != null) {
            request.addHeader("X-Correlation-Id", sent);
        }
        new CorrelationFilter((_, _, _, _) -> null, new RequestLog()).doFilter(request, response, (_, out) -> {
            logged.set(MDC.get("correlationId"));
            answer.write((HttpServletResponse) out);
        });
        assertThat(MDC.get("correlationId")).as("after the request").isNull();
        return response.getHeader("X-Correlation-Id");
    }

    @ParameterizedTest
    @NullAndEmptySource
    @ValueSource(
            strings = {"1234567", LONGEST_ACCEPTED + "x", "12345678 ", "1234_5678", "12345678\nfalse line", "ñandú-1234"
            })
    void NFR2_AC5_another_identifier_is_replaced_by_a_new_one(String sent) throws Exception {
        String id = send(sent, _ -> {});

        assertThat(id).isNotEqualTo(sent);
        assertThat(UUID.fromString(id)).hasToString(id);
        assertThat(logged).hasValue(id);
    }
}
