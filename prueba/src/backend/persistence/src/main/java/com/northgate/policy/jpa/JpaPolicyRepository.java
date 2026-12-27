package com.northgate.policy.infrastructure.persistence.repository;

import com.northgate.policy.application.port.IdGenerator;
import com.northgate.policy.domain.model.Policy;
import com.northgate.policy.domain.model.PolicyId;
import com.northgate.policy.domain.repository.PolicyRepository;
import com.northgate.policy.infrastructure.persistence.entity.PolicyEntity;
import com.northgate.policy.infrastructure.persistence.entity.PolicyEntityMapper;
import com.northgate.policy.infrastructure.persistence.entity.PolicyVersionEntity;
import com.northgate.policy.infrastructure.persistence.entity.PremiumMovementEntity;
import jakarta.persistence.EntityManager;
import jakarta.persistence.LockModeType;
import java.util.List;
import java.util.Objects;
import java.util.Optional;
import org.springframework.stereotype.Repository;

@Repository
class JpaPolicyRepository implements PolicyRepository {

    /**
     * The three tables in one statement, so PostgreSQL reads them at one moment, also while another agent saves a change.
     *
     * <p>A version is joined to the movement with the same number, or a policy with many of both would give a row for
     * each pair. This needs that a policy never has more versions than movements: both are numbered from 1 without gaps,
     * and a new version is always recorded together with a movement. A version without one would be lost in silence.
     */
    private static final String WHOLE_POLICY = """
            select p, m, v
            from PolicyEntity p
            join PremiumMovementEntity m on m.policyId = p.id
            left join PolicyVersionEntity v on v.policyId = p.id and v.number = m.number
            where p.id = :id
            order by m.number
            """;

    private final SpringDataPolicyVersions versions;
    private final SpringDataMovements movements;
    private final EntityManager entities;
    private final IdGenerator ids;

    JpaPolicyRepository(
            SpringDataPolicyVersions versions, SpringDataMovements movements, EntityManager entities, IdGenerator ids) {
        this.versions = versions;
        this.movements = movements;
        this.entities = entities;
        this.ids = ids;
    }

    @Override
    public Optional<Policy> findById(PolicyId id) {
        List<Object[]> rows = entities.createQuery(WHOLE_POLICY, Object[].class)
                .setParameter("id", id.value())
                .getResultList();
        return rows.stream()
                .findFirst()
                .map(first -> PolicyEntityMapper.toPolicy(
                        (PolicyEntity) first[0],
                        rows.stream()
                                .map(row -> (PolicyVersionEntity) row[2])
                                .filter(Objects::nonNull)
                                .toList(),
                        rows.stream().map(row -> (PremiumMovementEntity) row[1]).toList()));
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
