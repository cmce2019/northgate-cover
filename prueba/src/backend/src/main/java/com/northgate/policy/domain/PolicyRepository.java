package com.northgate.policy.domain;

import java.util.Optional;

public interface PolicyRepository {

    Optional<Policy> findById(PolicyId id);

    /**
     * Fails if the number or the quote already has a policy.
     */
    void save(Policy policy);
}
