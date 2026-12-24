package com.northgate.policy.infrastructure.persistence;

import com.northgate.policy.application.IdGenerator;
import com.northgate.policy.domain.Policy;
import com.northgate.policy.domain.PolicyId;
import com.northgate.policy.domain.PolicyRepository;
import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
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
        return policies.findById(id.value()).map(this::toPolicy);
    }

    /** The children are read after the lock and on their own: PostgreSQL rejects a lock on an outer join. */
    @Override
    public Optional<Policy> findForUpdate(PolicyId id) {
        return Optional.ofNullable(entities.find(PolicyEntity.class, id.value(), LockModeType.PESSIMISTIC_WRITE))
                .map(this::toPolicy);
    }

    private Policy toPolicy(PolicyEntity row) {
        return PolicyEntityMapper.toPolicy(
                row, versions.findByPolicyIdOrderByNumber(row.id), movements.findByPolicyIdOrderByNumber(row.id));
    }

    /**
     * Only inserts versions and movements. Those of a stored policy do not change its row, and Hibernate would then keep
     * its revision: the increment is forced.
     */
    @Override
    public void save(Policy policy) {
        PolicyEntity stored = entities.find(PolicyEntity.class, policy.id().value());
        int storedVersions = 0;
        int storedMovements = 0;
        if (stored == null) {
            entities.persist(PolicyEntityMapper.toEntity(policy));
        } else {
            storedVersions = versions.findByPolicyIdOrderByNumber(stored.id).size();
            storedMovements = movements.findByPolicyIdOrderByNumber(stored.id).size();
            entities.lock(stored, LockModeType.PESSIMISTIC_FORCE_INCREMENT);
        }
        policy.versions().stream()
                .skip(storedVersions)
                .forEach(version -> entities.persist(PolicyEntityMapper.toEntity(ids.newId(), policy.id(), version)));
        PolicyEntityMapper.toMovementEntities(policy).stream()
                .skip(storedMovements)
                .forEach(entities::persist);
        UniqueKeys.flush(entities);
    }
}
