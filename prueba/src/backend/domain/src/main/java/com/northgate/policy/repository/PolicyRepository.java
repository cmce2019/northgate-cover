package com.northgate.policy.domain.repository;

import com.northgate.policy.domain.model.Policy;
import com.northgate.policy.domain.model.PolicyId;
import java.util.Optional;

public interface PolicyRepository {

    Optional<Policy> findById(PolicyId id);

    /** Locks the policy until the transaction ends, so that two changes never start from the same state. */
    Optional<Policy> findForUpdate(PolicyId id);

    /**
     * Stores a new policy, or adds the new versions and movements of a stored one and raises its revision by one.
     * Fails if the number or the quote of a new policy already has one.
     */
    void save(Policy policy);
}
