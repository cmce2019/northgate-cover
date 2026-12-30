package com.northgate.app.filter;

import static org.assertj.core.api.Assertions.assertThat;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.security.core.context.SecurityContextImpl;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;
import org.springframework.security.web.context.RequestAttributeSecurityContextRepository;
import org.springframework.web.servlet.HandlerExceptionResolver;
import org.springframework.web.servlet.HandlerMapping;
import org.springframework.web.servlet.ModelAndView;

/** The request line, written through the filter that calls it. */
class RequestLogTest {
    private final Logger logger = (Logger) LoggerFactory.getLogger(RequestLog.class);
    private final ListAppender<ILoggingEvent> appender = new ListAppender<>();
    private final MockHttpServletRequest request = new MockHttpServletRequest("GET", "/api/v1/quotes/secret");
    private final MockHttpServletResponse response = new MockHttpServletResponse();

    /** Answers every failure with 500, as the advice does. */
    private final HandlerExceptionResolver resolver = (_, answer, _, _) -> {
        ((HttpServletResponse) answer).setStatus(500);
        return new ModelAndView();
    };

    @BeforeEach
    void listen() {
        loggedInAs("agent-7", "Name Of The Agent");
        appender.start();
        logger.addAppender(appender);
    }

    @AfterEach
    void stop() {
        logger.detachAppender(appender);
    }

    /** Where the security filter leaves the token of a request that it accepted. */
    private void loggedInAs(String sub, String name) {
        Jwt token = Jwt.withTokenValue("not-a-real-token")
                .header("alg", "RS256")
                .subject(sub)
                .claim("name", name)
                .build();
        request.setAttribute(
                RequestAttributeSecurityContextRepository.DEFAULT_REQUEST_ATTR_NAME,
                new SecurityContextImpl(new JwtAuthenticationToken(token, List.of())));
    }

    private void send(HandlerExceptionResolver exceptions, FilterChain chain) throws ServletException, IOException {
        new CorrelationFilter(exceptions, new RequestLog()).doFilter(request, response, chain);
    }

    private void answer(String route, int status) throws ServletException, IOException {
        send(resolver, (in, out) -> {
            if (route != null) {
                in.setAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE, route);
            }
            ((HttpServletResponse) out).setStatus(status);
        });
    }

    private Map<String, Object> onlyLine() {
        assertThat(appender.list).hasSize(1);
        return appender.list.getFirst().getKeyValuePairs().stream()
                .collect(Collectors.toMap(pair -> pair.key, pair -> pair.value));
    }

    @Test
    void S14_AC1_the_line_has_the_data_of_the_request_and_no_error_code_without_an_error() throws Exception {
        answer("/api/v1/quotes/{quoteId}", 200);

        Map<String, Object> line = onlyLine();
        assertThat(line)
                .containsOnlyKeys("event", "method", "route", "status", "durationMs", "agentId")
                .containsEntry("event", "request")
                .containsEntry("method", "GET")
                .containsEntry("route", "/api/v1/quotes/{quoteId}")
                .containsEntry("agentId", "agent-7");
        assertThat((Long) line.get("durationMs")).isNotNegative();
    }
}
