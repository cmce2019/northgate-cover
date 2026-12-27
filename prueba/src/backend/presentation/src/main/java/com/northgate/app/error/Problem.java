package com.northgate.app.web.error;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.util.List;
import java.util.Map;

/** The body of every error, as {@code Problem} in the contract. */
record Problem(
        String type,
        String title,
        int status,
        String detail,
        @JsonInclude(JsonInclude.Include.NON_NULL) String instance,
        String code,
        String correlationId,
        Map<String, String> params,
        @JsonInclude(JsonInclude.Include.NON_EMPTY) List<FieldProblem> errors) {

    Problem {
        params = Map.copyOf(params);
        errors = List.copyOf(errors);
    }

    record FieldProblem(String field, FieldCode code, String message) {}
}
