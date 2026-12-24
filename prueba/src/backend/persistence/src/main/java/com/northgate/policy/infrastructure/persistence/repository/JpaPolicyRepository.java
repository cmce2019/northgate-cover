package com.northgate.policy.infrastructure.persistence.repository;

import com.northgate.policy.application.port.IdGenerator;
import com.northgate.policy.domain.model.Policy;
import com.northgate.policy.domain.model.PolicyId;
import com.northgate.policy.domain.repository.PolicyRepository;
import com.northgate.policy.infrastructure.persistence.entity.PolicyEntity;
import com.northgate.policy.infrastructure.persistence.entity.PolicyEntityMapper;
import com.northgate.policy.infrastructure.persistence.entity.PolicyVersionEntity;
import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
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
     * Inserts the new versions and movements. Of the stored ones it writes only the reversal of a version, and never a
     * movement.
     *
     * <p>The revision of a stored policy grows by one. A change of its row does that by itself and new children do not,
     * so the rows are written first and the increment is forced after them: Hibernate then adds it only once.
     */
    @Override
    public void save(Policy policy) {
        PolicyEntity stored = entities.find(PolicyEntity.class, policy.id().value());
        List<PolicyVersionEntity> storedVersions = List.of();
        int storedMovements = 0;
        if (stored == null) {
            entities.persist(PolicyEntityMapper.toEntity(policy));
        } else {
            storedVersions = versions.findByPolicyIdOrderByNumber(policy.id().value());
            storedMovements =
                    movements.findByPolicyIdOrderByNumber(policy.id().value()).size();
            PolicyEntityMapper.update(policy, stored, storedVersions);
        }
        policy.versions().stream()
                .skip(storedVersions.size())
                .forEach(version -> entities.persist(PolicyEntityMapper.toEntity(ids.newId(), policy.id(), version)));
        PolicyEntityMapper.toMovementEntities(policy).stream()
                .skip(storedMovements)
                .forEach(entities::persist);
        UniqueKeys.flush(entities);
        if (stored != null) {
            entities.lock(stored, LockModeType.PESSIMISTIC_FORCE_INCREMENT);
        }
    }
}
