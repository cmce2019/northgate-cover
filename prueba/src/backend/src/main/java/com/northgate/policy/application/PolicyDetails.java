package com.northgate.policy.application;

import com.northgate.policy.domain.Policy;
import com.northgate.policy.domain.PolicyStatus;
import com.northgate.policy.domain.PolicyVersion;
import java.time.LocalDate;
import java.util.Optional;

/**
 * A policy, its status today and the version in force today, so that the web layer needs no clock.
 *
 * @param versionInForce {@code null} outside the term and from the cancellation
 */
public record PolicyDetails(Policy policy, PolicyStatus status, PolicyVersion versionInForce) {

    static PolicyDetails of(Policy policy, LocalDate today) {
        return new PolicyDetails(
                policy, policy.status(today), policy.versionInForceOn(today).orElse(null));
    }

    public Optional<PolicyVersion> inForce() {
        return Optional.ofNullable(versionInForce);
    }
}
