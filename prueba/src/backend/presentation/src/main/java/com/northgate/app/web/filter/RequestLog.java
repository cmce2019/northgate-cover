package com.northgate.app.web.filter;

import com.northgate.quoting.application.port.CurrentAgent;
import jakarta.servlet.http.HttpServletRequest;
import java.time.Duration;
import java.util.Objects;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerMapping;

/**
 * The one line that every request leaves. Not a filter: {@code CorrelationFilter} calls it once it has answered what
 * a later filter threw, so the status is the one of the answer. The values are fields of their own, so a value from a
 * client can never look like another line.
 */
@Component
public class RequestLog {

    /** The request attribute in which the answer of an error leaves its code. */
    public static final String ERROR_CODE = RequestLog.class.getName() + ".errorCode";

    private static final Logger LOG = LoggerFactory.getLogger(RequestLog.class);
    private static final String HEALTH = "/api/v1/health";

    private final CurrentAgent agent;

    RequestLog(CurrentAgent agent) {
        this.agent = agent;
    }

    /** @param startNanos of {@link System#nanoTime()}, not of the clock, which tests stop */
    void write(HttpServletRequest request, int status, long startNanos) {
        // The pattern of the controller, never the path: a path has what the client sent.
        String route =
                Objects.toString(request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE), "unknown");
        // Docker asks every few seconds.
        if (status == HttpStatus.OK.value() && route.startsWith(HEALTH)) {
            return;
        }
        boolean warning = status == HttpStatus.CONFLICT.value()
                || status == HttpStatus.PRECONDITION_FAILED.value()
                || status >= HttpStatus.INTERNAL_SERVER_ERROR.value();
        var line = (warning ? LOG.atWarn() : LOG.atInfo())
                .addKeyValue("event", "request")
                .addKeyValue("method", request.getMethod())
                .addKeyValue("route", route)
                .addKeyValue("status", status)
                .addKeyValue(
                        "durationMs",
                        Duration.ofNanos(System.nanoTime() - startNanos).toMillis())
                .addKeyValue("agentId", agent.id());
        Object errorCode = request.getAttribute(ERROR_CODE);
        if (errorCode != null) {
            line = line.addKeyValue("errorCode", errorCode);
        }
        line.log("Request");
    }
}
