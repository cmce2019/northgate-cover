package com.northgate.policy.repository;

import com.northgate.policy.model.Policy;
import com.northgate.policy.model.PolicyId;
import java.util.Optional;

public interface PolicyRepository {

    Optional<Policy> findById(PolicyId id);

    /**
     * Fails if the number or the quote already has a policy.
     */
    void save(Policy policy);
}
