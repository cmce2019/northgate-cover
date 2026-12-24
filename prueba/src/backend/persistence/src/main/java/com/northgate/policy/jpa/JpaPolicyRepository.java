package com.northgate.policy.jpa;

import com.northgate.policy.entity.PolicyEntity;
import com.northgate.policy.entity.PolicyEntityMapper;
import com.northgate.policy.entity.PolicyVersionEntity;
import com.northgate.policy.entity.PremiumMovementEntity;
import com.northgate.policy.model.Policy;
import com.northgate.policy.model.PolicyId;
import com.northgate.policy.port.IdGenerator;
import com.northgate.policy.repository.PolicyRepository;
import jakarta.persistence.EntityManager;
import java.util.List;
import java.util.Optional;
import org.springframework.stereotype.Repository;

@Repository
class JpaPolicyRepository implements PolicyRepository {

    private final SpringDataPolicies policies;
    private final SpringDataPolicyVersions versions;
    private final SpringDataMovements movements;
    private final EntityManager entities;
    private final IdGenerator ids;

    JpaPolicyRepository(
            SpringDataPolicies policies,
            SpringDataPolicyVersions versions,
            SpringDataMovements movements,
            EntityManager entities,
            IdGenerator ids) {
        this.policies = policies;
        this.versions = versions;
        this.movements = movements;
        this.entities = entities;
        this.ids = ids;
    }

    @Override
    public Optional<Policy> findById(PolicyId id) {
        return policies.findById(id.value())
                .map(row -> PolicyEntityMapper.toPolicy(
                        row,
                        versions.findByPolicyIdOrderByNumber(row.id),
                        movements.findByPolicyIdOrderByNumber(row.id)));
    }

    /** Only inserts: nothing changes a policy yet. */
    @Override
    public void save(Policy policy) {
        entities.persist(PolicyEntityMapper.toEntity(policy));
        policy.versions()
                .forEach(version -> entities.persist(PolicyEntityMapper.toEntity(ids.newId(), policy.id(), version)));
        List<PremiumMovementEntity> rows = PolicyEntityMapper.toMovementEntities(policy);
        rows.forEach(entities::persist);
        UniqueKeys.flush(entities);
    }
}
