package com.northgate.policy.jpa;

import com.northgate.policy.entity.PolicyEntity;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface SpringDataPolicies extends JpaRepository<PolicyEntity, UUID> {}
