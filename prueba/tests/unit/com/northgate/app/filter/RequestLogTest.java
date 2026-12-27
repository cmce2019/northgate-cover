package com.northgate.app.filter;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import ch.qos.logback.classic.Level;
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
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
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

    @ParameterizedTest
    @CsvSource({
        "200, INFO",
        "201, INFO",
        "400, INFO",
        "404, INFO",
        "405, INFO",
        "409, WARN",
        "412, WARN",
        "422, INFO",
        "428, INFO",
        "500, WARN",
        "503, WARN"
    })
    void S14_AC2_the_level_depends_on_the_status(int status, String level) throws Exception {
        answer("/api/v1/quotes/{quoteId}", status);

        assertThat(onlyLine()).containsEntry("status", status);
        assertThat(appender.list.getFirst().getLevel()).isEqualTo(Level.toLevel(level));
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

    @Test
    void S14_AC2_a_request_that_no_controller_took_has_an_unknown_route() throws Exception {
        answer(null, 404);

        assertThat(onlyLine()).containsEntry("route", "unknown").doesNotContainValue("/api/v1/quotes/secret");
    }

    /** A 503 also comes after a controller took the request, not only for a save without a place. */
    @Test
    void S14_AC2_a_503_keeps_the_route_of_its_controller() throws Exception {
        answer("/api/v1/policies/{policyId}/endorsements", 503);

        assertThat(onlyLine()).containsEntry("route", "/api/v1/policies/{policyId}/endorsements");
    }

    @Test
    void S14_AC2_a_503_that_no_controller_took_has_an_unknown_route() throws Exception {
        answer(null, 503);

        assertThat(onlyLine()).containsEntry("route", "unknown");
    }

    @ParameterizedTest
    @CsvSource({"/api/v1/health, 200, 0", "/api/v1/health/**, 200, 0", "/api/v1/health, 503, 1"})
    void S14_AC5_logs_only_a_failed_health_check(String route, int status, int lines) throws Exception {
        answer(route, status);

        assertThat(appender.list)
                .hasSize(lines)
                .allSatisfy(line -> assertThat(line.getKeyValuePairs())
                        .anySatisfy(
                                pair -> assertThat(pair.key + "=" + pair.value).isEqualTo("status=" + status)));
    }

    /** The pattern of the controller has the list of the versions. The line says which one somebody uses. */
    @Test
    void S36_AC1_the_route_has_the_version_of_the_request_in_place_of_the_list() throws Exception {
        request.setAttribute(
                HandlerMapping.URI_TEMPLATE_VARIABLES_ATTRIBUTE, Map.of("version", "2", "quoteId", "secret"));

        answer("/api/v{version:1|2}/quotes/{quoteId}", 200);

        assertThat(onlyLine()).containsEntry("route", "/api/v2/quotes/{quoteId}");
    }

    @Test
    void S14_AC3_a_filter_that_throws_gives_one_line_with_the_answer_of_the_resolver() throws Exception {
        send(resolver, (_, _) -> {
            throw new ServletException("failed");
        });

        assertThat(onlyLine()).containsEntry("status", 500).containsEntry("route", "unknown");
    }

    @Test
    void S14_AC3_a_failure_that_nothing_answers_is_logged_as_500() {
        HandlerExceptionResolver none = (_, _, _, _) -> null;

        assertThatThrownBy(() -> send(none, (_, _) -> {
                    throw new ServletException("failed");
                }))
                .isInstanceOf(ServletException.class);

        assertThat(onlyLine()).containsEntry("status", 500);
    }

    @Test
    void S14_AC2_the_error_code_of_the_answer_is_in_the_line() throws Exception {
        send(resolver, (in, out) -> {
            in.setAttribute(RequestLog.ERROR_CODE, "POLICY_CHANGED");
            ((HttpServletResponse) out).setStatus(412);
        });

        assertThat(onlyLine()).containsEntry("errorCode", "POLICY_CHANGED");
        assertThat(List.of(appender.list.getFirst().getFormattedMessage())).containsExactly("Request");
    }

    /** A 403 comes after the token was accepted. */
    @Test
    void E04_AC7_the_line_of_a_403_has_the_sub_and_no_line_has_the_name() throws Exception {
        loggedInAs("sub-of-alba", "Alba Marsh");

        answer(null, 403);

        assertThat(onlyLine()).containsEntry("agentId", "sub-of-alba").doesNotContainValue("Alba Marsh");
    }

    /** A 401: the filter accepted no token, so it left none. */
    @Test
    void E04_AC7_the_line_of_a_request_without_an_accepted_token_has_no_agent() throws Exception {
        answer(null, 403);
        assertThat(onlyLine()).containsEntry("agentId", "agent-7");
        appender.list.clear();
        request.removeAttribute(RequestAttributeSecurityContextRepository.DEFAULT_REQUEST_ATTR_NAME);

        answer(null, 401);

        assertThat(onlyLine()).containsEntry("status", 401).doesNotContainKey("agentId");
    }
}
