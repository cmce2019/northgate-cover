package com.northgate.policy.controller;

import com.northgate.policy.command.CancelPolicyCommand;
import com.northgate.policy.command.EndorsePolicyCommand;
import com.northgate.policy.command.PreviewCancellationCommand;
import com.northgate.policy.command.PreviewEndorsementCommand;
import com.northgate.policy.request.CancelPolicyRequest;
import com.northgate.policy.request.EndorsePolicyRequest;
import com.northgate.policy.request.IssuePolicyRequest;
import com.northgate.policy.response.CancellationPreviewResponse;
import com.northgate.policy.response.EndorsementPreviewResponse;
import com.northgate.policy.response.PolicyResponse;
import com.northgate.policy.result.Changed;
import com.northgate.policy.result.Issued;
import com.northgate.policy.result.PolicyDetails;
import com.northgate.policy.service.CancelPolicy;
import com.northgate.policy.service.EndorsePolicy;
import com.northgate.policy.service.GetPolicy;
import com.northgate.policy.service.IssuePolicy;
import com.northgate.policy.service.PreviewCancellation;
import com.northgate.policy.service.PreviewEndorsement;
import com.northgate.policy.validation.IfMatch;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import java.net.URI;
import java.time.LocalDate;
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
@RequestMapping(path = "/policies", version = "1")
class PolicyController {

    private final IssuePolicy issuePolicy;
    private final GetPolicy getPolicy;

    private final EndorsePolicy endorsePolicy;
    private final CancelPolicy cancelPolicy;

    private final PreviewEndorsement previewEndorsement;
    private final PreviewCancellation previewCancellation;

    PolicyController(
            IssuePolicy issuePolicy,
            GetPolicy getPolicy,
            EndorsePolicy endorsePolicy,
            CancelPolicy cancelPolicy,
            PreviewEndorsement previewEndorsement,
            PreviewCancellation previewCancellation) {
        this.previewEndorsement = previewEndorsement;
        this.previewCancellation = previewCancellation;
        this.issuePolicy = issuePolicy;
        this.endorsePolicy = endorsePolicy;
        this.cancelPolicy = cancelPolicy;
        this.getPolicy = getPolicy;
    }

    /** The key comes first, so that it is checked before the body. {@code Location} has no host. */
    @PostMapping
    ResponseEntity<PolicyResponse> issue(
            @RequestHeader("Idempotency-Key") UUID key,
            @Valid @RequestBody IssuePolicyRequest request,
            HttpServletRequest http) {
        Issued issued = issuePolicy.issue(key, request.quoteId());
        var answer = answer(HttpStatus.CREATED, issued.details())
                .location(URI.create(http.getServletPath() + "/"
                        + issued.details().policy().id().value()));
        if (issued.replayed()) {
            answer.header("Idempotency-Replayed", "true");
        }
        return answer.body(PolicyResponse.of(issued.details()));
    }

    /** The order of the parameters is the order of the checks: key, {@code If-Match} and then the fields. */
    @PostMapping("/{policyId}/endorsements")
    ResponseEntity<PolicyResponse> endorse(
            @RequestHeader("Idempotency-Key") UUID key,
            @RequestHeader("If-Match") String ifMatch,
            @Valid @RequestBody EndorsePolicyRequest request,
            @PathVariable UUID policyId) {
        Changed changed = endorsePolicy.endorse(new EndorsePolicyCommand(
                policyId,
                request.insuredValueAmount(),
                LocalDate.parse(request.effectiveDate()),
                request.reason(),
                key,
                IfMatch.revision(ifMatch)));
        return answerTo(changed);
    }

    /** The checks of the change, without the one of the key, which a preview does not have. */
    @PostMapping("/{policyId}/endorsements/preview")
    EndorsementPreviewResponse previewEndorsement(
            @RequestHeader("If-Match") String ifMatch,
            @Valid @RequestBody EndorsePolicyRequest request,
            @PathVariable UUID policyId) {
        return EndorsementPreviewResponse.of(previewEndorsement.preview(new PreviewEndorsementCommand(
                policyId,
                request.insuredValueAmount(),
                LocalDate.parse(request.effectiveDate()),
                request.reason(),
                IfMatch.revision(ifMatch))));
    }

    /** The checks come in the same order as for an endorsement. */
    @PostMapping("/{policyId}/cancellation")
    ResponseEntity<PolicyResponse> cancel(
            @RequestHeader("Idempotency-Key") UUID key,
            @RequestHeader("If-Match") String ifMatch,
            @Valid @RequestBody CancelPolicyRequest request,
            @PathVariable UUID policyId) {
        Changed changed = cancelPolicy.cancel(new CancelPolicyCommand(
                policyId, LocalDate.parse(request.effectiveDate()), request.reason(), key, IfMatch.revision(ifMatch)));
        return answerTo(changed);
    }

    @PostMapping("/{policyId}/cancellation/preview")
    CancellationPreviewResponse previewCancellation(
            @RequestHeader("If-Match") String ifMatch,
            @Valid @RequestBody CancelPolicyRequest request,
            @PathVariable UUID policyId) {
        return CancellationPreviewResponse.of(previewCancellation.preview(new PreviewCancellationCommand(
                policyId, LocalDate.parse(request.effectiveDate()), request.reason(), IfMatch.revision(ifMatch))));
    }

    private static ResponseEntity<PolicyResponse> answerTo(Changed changed) {
        var answer = answer(HttpStatus.OK, changed.details());
        if (changed.replayed()) {
            answer.header("Idempotency-Replayed", "true");
        }
        return answer.body(PolicyResponse.of(changed.details()));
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
