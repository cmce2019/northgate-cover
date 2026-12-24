package com.northgate.policy.controller;

import com.northgate.policy.request.IssuePolicyRequest;
import com.northgate.policy.response.PolicyResponse;
import com.northgate.policy.result.Issued;
import com.northgate.policy.result.PolicyDetails;
import com.northgate.policy.service.GetPolicy;
import com.northgate.policy.service.IssuePolicy;
import jakarta.validation.Valid;
import java.net.URI;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(PolicyController.PATH)
class PolicyController {

    static final String PATH = "/api/v1/policies";

    private final IssuePolicy issuePolicy;
    private final GetPolicy getPolicy;

    PolicyController(IssuePolicy issuePolicy, GetPolicy getPolicy) {
        this.issuePolicy = issuePolicy;
        this.getPolicy = getPolicy;
    }

    /** The key comes first, so that it is checked before the body. {@code Location} has no host. */
    @PostMapping
    ResponseEntity<PolicyResponse> issue(
            @RequestHeader("Idempotency-Key") UUID key, @Valid @RequestBody IssuePolicyRequest request) {
        Issued issued = issuePolicy.issue(key, request.quoteId());
        var answer = answer(HttpStatus.CREATED, issued.details())
                .location(URI.create(PATH + "/" + issued.details().policy().id().value()));
        if (issued.replayed()) {
            answer.header("Idempotency-Replayed", "true");
        }
        return answer.body(PolicyResponse.of(issued.details()));
    }

    @GetMapping("/{policyId}")
    ResponseEntity<PolicyResponse> open(@PathVariable UUID policyId) {
        PolicyDetails details = getPolicy.byId(policyId);
        return answer(HttpStatus.OK, details).body(PolicyResponse.of(details));
    }

    private static ResponseEntity.BodyBuilder answer(HttpStatus status, PolicyDetails details) {
        return ResponseEntity.status(status).eTag("\"" + details.policy().revision() + "\"");
    }
}
