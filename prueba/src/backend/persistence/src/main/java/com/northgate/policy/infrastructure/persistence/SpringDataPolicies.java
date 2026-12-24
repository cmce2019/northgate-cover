package com.northgate.policy.infrastructure.persistence;

import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface SpringDataPolicies extends JpaRepository<PolicyEntity, UUID> {}
