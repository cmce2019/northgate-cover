package com.northgate.app.error;

import com.northgate.app.filter.CorrelationFilter;
import com.northgate.app.filter.RequestLog;
import com.northgate.app.validation.StrictUuid;
import com.northgate.shared.BusinessRuleViolation;
import java.util.List;
import java.util.Map;
import java.util.TreeMap;
import java.util.UUID;
import java.util.function.BinaryOperator;
import java.util.stream.Collectors;
import org.apache.tomcat.util.http.InvalidParameterException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.slf4j.MDC;
import org.springframework.beans.TypeMismatchException;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.dao.PessimisticLockingFailureException;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.dao.UncategorizedDataAccessException;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.HttpStatusCode;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.access.AccessDeniedException;
import org.springframework.security.authentication.AuthenticationServiceException;
import org.springframework.security.core.AuthenticationException;
import org.springframework.security.web.firewall.RequestRejectedException;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.validation.beanvalidation.LocalValidatorFactoryBean;
import org.springframework.web.accept.InvalidApiVersionException;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingRequestHeaderException;
import org.springframework.web.bind.ServletRequestBindingException;
import org.springframework.web.bind.WebDataBinder;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.InitBinder;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.context.request.RequestAttributes;
import org.springframework.web.context.request.ServletWebRequest;
import org.springframework.web.context.request.WebRequest;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.multipart.MultipartException;
import org.springframework.web.servlet.mvc.method.annotation.ResponseEntityExceptionHandler;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.exc.InvalidFormatException;

/** Turns every failure into the error format of the contract. The only advice of the application. */
@RestControllerAdvice
class ProblemAdvice extends ResponseEntityExceptionHandler {

    private static final Logger LOG = LoggerFactory.getLogger(ProblemAdvice.class);

    private final LocalValidatorFactoryBean validator;

    ProblemAdvice(LocalValidatorFactoryBean validator) {
        this.validator = validator;
    }

    /**
     * The validator that Spring Boot gives to MVC cannot check single values. Without this, one query parameter that
     * cannot be converted would hide the broken constraints of the others. A UUID is read as {@link StrictUuid} says.
     */
    @InitBinder
    void validateEveryValue(WebDataBinder binder) {
        binder.setValidator(validator);
        binder.registerCustomEditor(UUID.class, StrictUuid.parameterEditor());
    }

    @ExceptionHandler
    ResponseEntity<Object> violation(BusinessRuleViolation violation, WebRequest request) {
        HttpStatus status = switch (violation.kind()) {
            case RULE -> HttpStatus.UNPROCESSABLE_CONTENT;
            case NOT_FOUND -> HttpStatus.NOT_FOUND;
            case CONFLICT -> HttpStatus.CONFLICT;
            case STALE -> HttpStatus.PRECONDITION_FAILED;
        };
        FieldCode fieldCode =
                violation.code().endsWith("_OUT_OF_RANGE") ? FieldCode.OUT_OF_RANGE : FieldCode.INVALID_VALUE;
        List<Problem.FieldProblem> errors =
                violation
                        .field()
                        .map(field -> new Problem.FieldProblem(field, fieldCode, violation.getMessage()))
                        .stream()
                        .toList();
        return answer(status, violation.code(), violation.getMessage(), violation.params(), errors, request);
    }

    /** The last one is a lock that another transaction did not let go in time. */
    @ExceptionHandler({
        OptimisticLockingFailureException.class,
        DuplicateKeyException.class,
        PessimisticLockingFailureException.class
    })
    ResponseEntity<Object> concurrentChange(WebRequest request) {
        return answer(
                HttpStatus.CONFLICT,
                "CONCURRENT_CHANGE",
                "Another change was saved at the same time. Load the data again and retry.",
                request);
    }

    /**
     * No place for a save, or no connection: in time, but without a result. A failed commit ends here or below, also
     * when the change was stored and only the answer was lost. Every repository writes in its save, so a commit only
     * confirms and each of its failures means "try again". A cancelled statement, too: PostgreSQL can report a lock
     * limit in this way. Keys of the login server that cannot be read: nobody knows whether the token is good.
     */
    @ExceptionHandler({
        AuthenticationServiceException.class,
        NoPlaceForSave.class,
        CannotCreateTransactionException.class,
        DataAccessResourceFailureException.class,
        QueryTimeoutException.class
    })
    ResponseEntity<Object> unavailable(Exception failure, WebRequest request) {
        // Texts only: an exception as the last argument would print its stack trace.
        LOG.warn("Service unavailable ({}): {}", failure.getClass().getName(), reasonOf(failure));
        return answer(
                HttpStatus.SERVICE_UNAVAILABLE,
                "SERVICE_UNAVAILABLE",
                "The service is not available. Try again in a moment.",
                request);
    }

    /**
     * The deepest cause that says something. Often the deepest one of all says nothing, such as the end of a
     * connection or of a wait, and the message of the failure alone does not say of what.
     */
    private static String reasonOf(Throwable failure) {
        Throwable deepest = failure;
        String reason = null;
        for (Throwable cause = failure; cause != null; cause = cause.getCause()) {
            deepest = cause;
            String message = cause.getMessage();
            if (message != null && !message.isBlank()) {
                reason = cause.getClass().getName() + ": " + message;
            }
        }
        return reason != null ? reason : deepest.getClass().getName();
    }

    /** Without the reason: it would help to make a false token. */
    @ExceptionHandler
    ResponseEntity<Object> unauthenticated(AuthenticationException failure, WebRequest request) {
        return answer(HttpStatus.UNAUTHORIZED, "UNAUTHENTICATED", "Log in and try again.", request);
    }

    @ExceptionHandler
    ResponseEntity<Object> forbidden(AccessDeniedException failure, WebRequest request) {
        return answer(HttpStatus.FORBIDDEN, "FORBIDDEN", "You are not allowed to do this.", request);
    }

    /** The database also raises errors of this type, for example from a trigger. Those stay unexpected. */
    @ExceptionHandler
    ResponseEntity<Object> uncategorized(UncategorizedDataAccessException failure, WebRequest request) {
        return connectionLost(failure) ? unavailable(failure, request) : unexpected(failure, request);
    }

    /**
     * A connection that is lost inside a transaction: the database ended one that was too long, or stopped answering.
     * The rollback then fails, and its error replaces the first one. Compared by name, because only persistence may
     * use the types of Hibernate (ARC-11).
     */
    private static boolean connectionLost(UncategorizedDataAccessException failure) {
        Throwable cause = failure.getCause();
        return cause != null && cause.getClass().getName().equals("org.hibernate.TransactionException");
    }

    /** Client errors that only show when something reads the request. Their messages repeat what was sent. */
    @ExceptionHandler({InvalidParameterException.class, MultipartException.class, RequestRejectedException.class})
    ResponseEntity<Object> unreadable(WebRequest request) {
        return malformed(request);
    }

    /**
     * A version that cannot be read, such as {@code /api/%761}, or one that the endpoint does not have: there is nothing
     * there, like at every other unknown address. Spring would say 400.
     */
    @ExceptionHandler
    ResponseEntity<Object> unknownVersion(InvalidApiVersionException failure, WebRequest request) {
        return notFound(request);
    }

    @ExceptionHandler
    ResponseEntity<Object> unexpected(Exception failure, WebRequest request) {
        LOG.error("Unexpected error", failure);
        return answer(HttpStatus.INTERNAL_SERVER_ERROR, "INTERNAL_ERROR", "An unexpected error happened.", request);
    }

    @Override
    protected ResponseEntity<Object> handleMethodArgumentNotValid(
            MethodArgumentNotValidException exception, HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        Map<String, FieldCode> fields = exception.getBindingResult().getFieldErrors().stream()
                .collect(Collectors.toMap(
                        error -> error.getField(),
                        error -> FieldCode.ofConstraint(error.getCode()),
                        BinaryOperator.minBy(FieldCode::compareTo),
                        TreeMap::new));
        return validationFailed(fields, request);
    }

    /** A value of the path or a header. */
    @Override
    protected ResponseEntity<Object> handleTypeMismatch(
            TypeMismatchException exception, HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        if (exception instanceof MethodArgumentTypeMismatchException mismatch) {
            return validationFailed(Map.of(mismatch.getName(), FieldCode.INVALID_VALUE), request);
        }
        return super.handleTypeMismatch(exception, headers, status, request);
    }

    /** An unknown enum, or a date or UUID that cannot be read, is a wrong field and not a broken body. */
    @Override
    protected ResponseEntity<Object> handleHttpMessageNotReadable(
            HttpMessageNotReadableException exception, HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        if (exception.getCause() instanceof InvalidFormatException invalid
                && !invalid.getPath().isEmpty()) {
            return validationFailed(Map.of(pathOf(invalid), FieldCode.INVALID_VALUE), request);
        }
        return super.handleHttpMessageNotReadable(exception, headers, status, request);
    }

    /** An empty header is missing too: it has no value to convert. */
    @Override
    protected ResponseEntity<Object> handleServletRequestBindingException(
            ServletRequestBindingException exception, HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        String header = exception instanceof MissingRequestHeaderException missing ? missing.getHeaderName() : "";
        if (header.equals("Idempotency-Key")) {
            return answer(
                    HttpStatus.BAD_REQUEST,
                    "IDEMPOTENCY_KEY_REQUIRED",
                    "The header Idempotency-Key is required.",
                    request);
        }
        if (header.equals("If-Match")) {
            return answer(
                    HttpStatus.PRECONDITION_REQUIRED, "IF_MATCH_REQUIRED", "The header If-Match is required.", request);
        }
        return super.handleServletRequestBindingException(exception, headers, status, request);
    }

    /** Every other error that Spring MVC finds ends here. */
    @Override
    protected ResponseEntity<Object> handleExceptionInternal(
            Exception exception, Object body, HttpHeaders headers, HttpStatusCode status, WebRequest request) {
        ResponseEntity<Object> answer = switch (status.value()) {
            case 404 -> notFound(request);
            case 405 ->
                answer(
                        HttpStatus.METHOD_NOT_ALLOWED,
                        "METHOD_NOT_ALLOWED",
                        "This address does not accept this method.",
                        request);
            case 415 ->
                answer(
                        HttpStatus.UNSUPPORTED_MEDIA_TYPE,
                        "UNSUPPORTED_MEDIA_TYPE",
                        "The content type is not supported.",
                        request);
            default -> status.is4xxClientError() ? malformed(request) : unexpected(exception, request);
        };
        // Keeps headers such as Allow.
        return ResponseEntity.status(answer.getStatusCode())
                .headers(headers)
                .headers(answer.getHeaders())
                .body(answer.getBody());
    }

    private static ResponseEntity<Object> notFound(WebRequest request) {
        return answer(HttpStatus.NOT_FOUND, "NOT_FOUND", "There is nothing at this address.", request);
    }

    private static ResponseEntity<Object> malformed(WebRequest request) {
        return answer(HttpStatus.BAD_REQUEST, "MALFORMED_REQUEST", "The request cannot be read.", request);
    }

    private static String pathOf(JacksonException failure) {
        var path = new StringBuilder();
        for (JacksonException.Reference step : failure.getPath()) {
            if (step.getPropertyName() == null) {
                path.append('[').append(step.getIndex()).append(']');
            } else {
                path.append(path.isEmpty() ? "" : ".").append(step.getPropertyName());
            }
        }
        return path.toString();
    }

    private static ResponseEntity<Object> validationFailed(Map<String, FieldCode> fields, WebRequest request) {
        List<Problem.FieldProblem> errors = fields.entrySet().stream()
                .map(field -> new Problem.FieldProblem(
                        field.getKey(), field.getValue(), field.getValue().message()))
                .toList();
        return answer(
                HttpStatus.BAD_REQUEST, "VALIDATION_FAILED", "Some values are not valid.", Map.of(), errors, request);
    }

    private static ResponseEntity<Object> answer(HttpStatus status, String code, String detail, WebRequest request) {
        return answer(status, code, detail, Map.of(), List.of(), request);
    }

    private static ResponseEntity<Object> answer(
            HttpStatus status,
            String code,
            String detail,
            Map<String, String> params,
            List<Problem.FieldProblem> errors,
            WebRequest request) {
        request.setAttribute(RequestLog.ERROR_CODE, code, RequestAttributes.SCOPE_REQUEST);
        String instance = request instanceof ServletWebRequest servlet
                ? servlet.getRequest().getRequestURI()
                : null;
        var problem = new Problem(
                "urn:northgate:error:" + code,
                status.getReasonPhrase(),
                status.value(),
                detail,
                instance,
                code,
                MDC.get(CorrelationFilter.LOG_KEY),
                params,
                errors);
        return ResponseEntity.status(status)
                .contentType(MediaType.APPLICATION_PROBLEM_JSON)
                .body(problem);
    }
}
