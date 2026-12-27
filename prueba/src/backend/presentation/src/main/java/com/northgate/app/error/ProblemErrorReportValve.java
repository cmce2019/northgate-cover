package com.northgate.app.web.error;

import com.northgate.app.web.filter.CorrelationFilter;
import java.io.IOException;
import java.io.Writer;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import org.apache.catalina.connector.Request;
import org.apache.catalina.connector.Response;
import org.apache.catalina.valves.ErrorReportValve;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import tools.jackson.databind.json.JsonMapper;

/**
 * The error page of Tomcat, for requests that it rejects before any filter or controller sees them, such as an encoded
 * slash. Public because Tomcat creates it from its class name.
 */
public final class ProblemErrorReportValve extends ErrorReportValve {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    @Override
    protected void report(Request request, Response response, Throwable failure) {
        int rejected = response.getStatus();
        if (rejected < 400 || response.getContentWritten() > 0 || !response.setErrorReported()) {
            return;
        }
        // 501 and 505 say that the request uses something unknown: the client's mistake, too.
        boolean defect = rejected >= 500 && rejected != 501 && rejected != 505;
        HttpStatus status = defect ? HttpStatus.INTERNAL_SERVER_ERROR : HttpStatus.BAD_REQUEST;
        String code = defect ? "INTERNAL_ERROR" : "MALFORMED_REQUEST";
        String detail = defect ? "An unexpected error happened." : "The request cannot be read.";
        String id = CorrelationFilter.idFor(request.getHeader(CorrelationFilter.HEADER));
        var problem = new Problem(
                "urn:northgate:error:" + code,
                status.getReasonPhrase(),
                status.value(),
                detail,
                null,
                code,
                id,
                Map.of(),
                List.of());

        response.setStatus(status.value());
        response.setHeader(CorrelationFilter.HEADER, id);
        response.setHeader(HttpHeaders.CACHE_CONTROL, "no-store");
        response.setContentType(MediaType.APPLICATION_PROBLEM_JSON_VALUE);
        response.setCharacterEncoding(StandardCharsets.UTF_8);
        write(response, problem);
    }

    private void write(Response response, Problem problem) {
        try {
            Writer writer = response.getReporter();
            if (writer != null) {
                writer.write(JSON.writeValueAsString(problem));
                response.finishResponse();
            }
        } catch (IOException e) {
            // The client has gone: there is nobody left to answer.
            container.getLogger().debug("The error could not be sent", e);
        }
    }
}
