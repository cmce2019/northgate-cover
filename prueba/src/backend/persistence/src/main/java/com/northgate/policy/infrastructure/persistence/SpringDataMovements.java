package com.northgate.policy.infrastructure.persistence;

import java.util.List;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface SpringDataMovements extends JpaRepository<PremiumMovementEntity, UUID> {

    List<PremiumMovementEntity> findByPolicyIdOrderByNumber(UUID policyId);
}
