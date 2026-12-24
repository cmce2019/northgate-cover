package com.northgate.shared;

import java.util.Map;
import java.util.Optional;

/** Base of every business error. Its code is stable: clients take their texts from it. */
public abstract class BusinessRuleViolation extends RuntimeException {

    private final String code;
    private final ViolationKind kind;
    private final String field;
    private final transient Map<String, String> params;

    /**
     * @param detail English text for clients that do not map codes
     * @param field name in the request of the value that is wrong, or {@code null}
     * @param params values for the message, such as limits. Empty when there are none
     */
    protected BusinessRuleViolation(
            String code, ViolationKind kind, String detail, String field, Map<String, String> params) {
        super(detail);
        this.code = code;
        this.kind = kind;
        this.field = field;
        this.params = Map.copyOf(params);
    }

    public String code() {
        return code;
    }

    public ViolationKind kind() {
        return kind;
    }

    public Optional<String> field() {
        return Optional.ofNullable(field);
    }

    public Map<String, String> params() {
        return params;
    }
}
