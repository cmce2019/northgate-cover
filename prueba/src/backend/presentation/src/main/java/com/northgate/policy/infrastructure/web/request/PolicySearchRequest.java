package com.northgate.policy.infrastructure.web.request;

import com.northgate.policy.domain.model.PolicyStatus;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

/**
 * The query parameters of the search. One record, so that one answer can name every wrong one.
 *
 * @param q without its outer spaces, and {@code null} when blank. The database cannot read the character 0
 */
public record PolicySearchRequest(
        @Size(max = 200) @Pattern(regexp = "\\P{Cc}*") String q,
        PolicyStatus status,
        @Min(0) Integer page,
        @Min(1) @Max(100) Integer size) {

    public PolicySearchRequest {
        q = q == null || q.isBlank() ? null : q.strip();
        page = page == null ? Integer.valueOf(0) : page;
        size = size == null ? Integer.valueOf(20) : size;
    }
}
