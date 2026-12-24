package com.northgate.policy.result;

import com.northgate.policy.model.Policy;
import com.northgate.policy.model.PolicyStatus;
import com.northgate.policy.model.PolicyVersion;
import java.time.LocalDate;
import java.util.Optional;

/**
 * A policy, its status today and the version in force today, so that the web layer needs no clock.
 *
 * @param versionInForce {@code null} outside the term and from the cancellation
 */
public record PolicyDetails(Policy policy, PolicyStatus status, PolicyVersion versionInForce) {

    public static PolicyDetails of(Policy policy, LocalDate today) {
        return new PolicyDetails(
                policy, policy.status(today), policy.versionInForceOn(today).orElse(null));
    }

    public Optional<PolicyVersion> inForce() {
        return Optional.ofNullable(versionInForce);
    }
}
