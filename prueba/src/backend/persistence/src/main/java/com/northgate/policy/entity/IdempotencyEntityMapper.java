package com.northgate.policy.infrastructure.persistence.entity;

import com.northgate.policy.application.port.IdempotencyRecord;
import com.northgate.policy.domain.model.PolicyId;
import java.util.UUID;

public final class IdempotencyEntityMapper {

    private IdempotencyEntityMapper() {}

    public static IdempotencyEntity toEntity(UUID id, IdempotencyRecord record) {
        var row = new IdempotencyEntity();
        row.id = id;
        row.agentId = record.agentId();
        row.idempotencyKey = record.key();
        row.operation = record.operation();
        row.requestHash = record.requestHash();
        row.policyId = record.policyId().value();
        row.createdAt = record.createdAt();
        return row;
    }

    public static IdempotencyRecord toRecord(IdempotencyEntity row) {
        return new IdempotencyRecord(
                row.agentId,
                row.idempotencyKey,
                row.operation,
                row.requestHash,
                new PolicyId(row.policyId),
                row.createdAt);
    }
}
