package com.northgate.policy.jpa;

import com.northgate.policy.entity.PolicyVersionEntity;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface SpringDataPolicyVersions extends JpaRepository<PolicyVersionEntity, UUID> {

    List<PolicyVersionEntity> findByPolicyIdOrderByNumber(UUID policyId);
}
