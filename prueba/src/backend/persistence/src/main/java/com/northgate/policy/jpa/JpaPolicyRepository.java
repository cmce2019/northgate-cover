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
        return policies.findById(id.value()).map(row -> toPolicy(id, row));
    }

    /** The children are read after the lock and on their own: PostgreSQL rejects a lock on an outer join. */
    @Override
    public Optional<Policy> findForUpdate(PolicyId id) {
        return Optional.ofNullable(entities.find(PolicyEntity.class, id.value(), LockModeType.PESSIMISTIC_WRITE))
                .map(row -> toPolicy(id, row));
    }

    private Policy toPolicy(PolicyId id, PolicyEntity row) {
        return PolicyEntityMapper.toPolicy(
                row,
                versions.findByPolicyIdOrderByNumber(id.value()),
                movements.findByPolicyIdOrderByNumber(id.value()));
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
