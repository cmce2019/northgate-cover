package com.northgate.policy.infrastructure.persistence.repository;

import com.northgate.policy.infrastructure.persistence.entity.PolicyEntity;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface SpringDataPolicies extends JpaRepository<PolicyEntity, UUID> {}
