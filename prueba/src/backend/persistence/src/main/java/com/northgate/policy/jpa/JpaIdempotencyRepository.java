package com.northgate.policy.infrastructure.persistence.repository;

import com.northgate.policy.application.port.IdGenerator;
import com.northgate.policy.application.port.IdempotencyRecord;
import com.northgate.policy.application.port.IdempotencyRepository;
import com.northgate.policy.infrastructure.persistence.entity.IdempotencyEntityMapper;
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
        return rows.findByAgentIdAndIdempotencyKey(agentId, key).map(IdempotencyEntityMapper::toRecord);
    }

    @Override
    public void save(IdempotencyRecord record) {
        entities.persist(IdempotencyEntityMapper.toEntity(ids.newId(), record));
        UniqueKeys.flush(entities);
    }
}
