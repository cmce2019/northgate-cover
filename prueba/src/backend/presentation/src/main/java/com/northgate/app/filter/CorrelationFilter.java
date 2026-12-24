package com.northgate.app.filter;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpServletResponseWrapper;
import java.io.IOException;
import java.util.UUID;
import java.util.regex.Pattern;
import org.slf4j.MDC;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.http.HttpHeaders;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.servlet.HandlerExceptionResolver;

/**
 * Gives every request the identifier that joins its response and its log lines, and every response the default cache
 * header. Runs first, so that whatever fails later has both.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE)
public class CorrelationFilter extends OncePerRequestFilter {

    public static final String HEADER = "X-Correlation-Id";
    public static final String LOG_KEY = "correlationId";
    private static final Pattern ACCEPTED = Pattern.compile("[A-Za-z0-9-]{8,64}");

    private final HandlerExceptionResolver exceptions;

    private final RequestLog requests;

    public CorrelationFilter(@Qualifier("handlerExceptionResolver") HandlerExceptionResolver exceptions, RequestLog requests) {
        this.exceptions = exceptions;
        this.requests = requests;
    }

    /** The identifier that was sent if it can be trusted in a header and a log, else a new one. */
    public static String idFor(String sent) {
        return sent != null && ACCEPTED.matcher(sent).matches()
                ? sent
                : UUID.randomUUID().toString();
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String id = idFor(request.getHeader(HEADER));
        response.setHeader(HEADER, id);
        try (var _ = MDC.putCloseable(LOG_KEY, id)) {
            long start = System.nanoTime();
            boolean answered = false;
            try {
                passOn(request, new NotStoredByDefault(response), chain);
                answered = true;
            } finally {
                // What nothing here could answer, Tomcat answers with 500, unless the answer has already left.
                int status = answered || response.isCommitted()
                        ? response.getStatus()
                        : HttpServletResponse.SC_INTERNAL_SERVER_ERROR;
                requests.write(request, status, start);
            }
        }
    }

    /**
     * A later filter that fails is outside Spring MVC. Its exception is answered here as one of a controller, while the
     * identifier is still in the log context.
     */
    private void passOn(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        try {
            chain.doFilter(request, response);
        } catch (Exception failure) {
            if (response.isCommitted()) {
                throw failure;
            }
            response.resetBuffer();
            if (exceptions.resolveException(request, response, null, failure) == null) {
                throw failure;
            }
        }
    }

    /** Sends {@code no-store} until something sets a cache header of its own, which then replaces it. */
    private static final class NotStoredByDefault extends HttpServletResponseWrapper {

        private boolean byDefault = true;

        NotStoredByDefault(HttpServletResponse response) {
            super(response);
            super.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
        }

        @Override
        public void setHeader(String name, String value) {
            if (HttpHeaders.CACHE_CONTROL.equalsIgnoreCase(name)) {
                byDefault = false;
            }
            super.setHeader(name, value);
        }

        @Override
        public void addHeader(String name, String value) {
            if (byDefault && HttpHeaders.CACHE_CONTROL.equalsIgnoreCase(name)) {
                setHeader(name, value);
            } else {
                super.addHeader(name, value);
            }
        }
    }
}
