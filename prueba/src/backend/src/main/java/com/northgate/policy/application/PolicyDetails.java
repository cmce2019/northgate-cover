package com.northgate.policy.application;

import com.northgate.policy.domain.NoPremiumReason;
import com.northgate.policy.domain.Policy;
import com.northgate.policy.domain.PolicyStatus;
import com.northgate.policy.domain.PolicyVersion;
import com.northgate.policy.domain.VersionState;
import java.time.LocalDate;
import java.util.List;
import java.util.Optional;

/**
 * A policy, its status today, the version in force today and the state of each version, so that the web layer needs no
 * clock.
 *
 * @param versionInForce {@code null} outside the term and from the cancellation
 * @param reasonWithoutPremium {@code null} when a version is in force
 * @param versionStates in the order of the versions of the policy
 */
public record PolicyDetails(
        Policy policy,
        PolicyStatus status,
        PolicyVersion versionInForce,
        NoPremiumReason reasonWithoutPremium,
        List<VersionState> versionStates) {

    public PolicyDetails {
        versionStates = List.copyOf(versionStates);
    }

    static PolicyDetails of(Policy policy, LocalDate today) {
        return new PolicyDetails(
                policy,
                policy.status(today),
                policy.versionInForceOn(today).orElse(null),
                policy.noPremiumReasonOn(today).orElse(null),
                policy.versionStatesOn(today));
    }

    public Optional<PolicyVersion> inForce() {
        return Optional.ofNullable(versionInForce);
    }

    public Optional<NoPremiumReason> noPremiumReason() {
        return Optional.ofNullable(reasonWithoutPremium);
    }
}
