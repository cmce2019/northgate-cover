package com.northgate.policy.jpa;

import com.northgate.policy.entity.PremiumMovementEntity;
import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface SpringDataMovements extends JpaRepository<PremiumMovementEntity, UUID> {

    List<PremiumMovementEntity> findByPolicyIdOrderByNumber(UUID policyId);
}
