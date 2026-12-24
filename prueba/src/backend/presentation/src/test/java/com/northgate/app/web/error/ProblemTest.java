package com.northgate.app.web.error;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

class ProblemTest {

    @Test
    void NFR2_AC1_a_problem_copies_its_params_and_errors() {
        var params = new HashMap<String, String>();
        var errors = new ArrayList<Problem.FieldProblem>();
        var problem = new Problem("type", "title", 400, "detail", "/api", "CODE", "id", params, errors);

        params.put("min", "1");
        errors.add(new Problem.FieldProblem("field", FieldCode.REQUIRED, "Is required."));

        assertThat(problem.params()).isEmpty();
        assertThat(problem.errors()).isEmpty();
        Map<String, String> copiedParams = problem.params();
        List<Problem.FieldProblem> copiedErrors = problem.errors();
        assertThatThrownBy(() -> copiedParams.put("a", "b")).isInstanceOf(UnsupportedOperationException.class);
        assertThatThrownBy(copiedErrors::clear).isInstanceOf(UnsupportedOperationException.class);
    }
}
