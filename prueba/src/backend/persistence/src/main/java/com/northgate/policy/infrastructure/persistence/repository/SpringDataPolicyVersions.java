package com.northgate.policy.infrastructure.persistence.repository;

import com.northgate.policy.infrastructure.persistence.entity.PolicyVersionEntity;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface SpringDataPolicyVersions extends JpaRepository<PolicyVersionEntity, UUID> {

    List<PolicyVersionEntity> findByPolicyIdOrderByNumber(UUID policyId);
}
