package com.northgate.policy.infrastructure.persistence;

import com.northgate.policy.application.IdGenerator;
import com.northgate.policy.application.IdempotencyRecord;
import com.northgate.policy.application.IdempotencyRepository;
import com.northgate.policy.domain.PolicyId;
import jakarta.persistence.EntityManager;
import java.util.Optional;
import java.util.UUID;
import org.springframework.stereotype.Repository;

@Repository
class JpaIdempotencyRepository implements IdempotencyRepository {

    private final SpringDataIdempotency rows;
    private final EntityManager entities;
    private final IdGenerator ids;

    JpaIdempotencyRepository(SpringDataIdempotency rows, EntityManager entities, IdGenerator ids) {
        this.rows = rows;
        this.entities = entities;
        this.ids = ids;
    }

    @Override
    public Optional<IdempotencyRecord> find(String agentId, UUID key) {
        return rows.findByAgentIdAndIdempotencyKey(agentId, key)
                .map(row -> new IdempotencyRecord(
                        row.agentId,
                        row.idempotencyKey,
                        row.operation,
                        row.requestHash,
                        new PolicyId(row.policyId),
                        row.createdAt));
    }

    @Override
    public void save(IdempotencyRecord record) {
        var row = new IdempotencyEntity();
        row.id = ids.newId();
        row.agentId = record.agentId();
        row.idempotencyKey = record.key();
        row.operation = record.operation();
        row.requestHash = record.requestHash();
        row.policyId = record.policyId().value();
        row.createdAt = record.createdAt();
        entities.persist(row);
        UniqueKeys.flush(entities);
    }
}
