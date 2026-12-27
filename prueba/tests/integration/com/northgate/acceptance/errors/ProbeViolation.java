package com.northgate.acceptance.errors;

import com.northgate.shared.BusinessRuleViolation;
import com.northgate.shared.ViolationKind;
import java.util.Map;

final class ProbeViolation extends BusinessRuleViolation {

    ProbeViolation(String code, ViolationKind kind, String detail, String field, Map<String, String> params) {
        super(code, kind, detail, field, params);
    }
}
