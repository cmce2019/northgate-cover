package com.northgate.policy.infrastructure.persistence.repository;

import jakarta.persistence.EntityManager;
import org.hibernate.exception.ConstraintViolationException;
import org.springframework.dao.DuplicateKeyException;

final class UniqueKeys {

    private static final String UNIQUE_VIOLATION = "23505";

    private UniqueKeys() {}

    /**
     * Writes now, so that a repeated unique key fails here. Hibernate gives the same exception for every integrity
     * failure, and the others are defects.
     */
    static void flush(EntityManager entities) {
        try {
            entities.flush();
        } catch (ConstraintViolationException e) {
            if (UNIQUE_VIOLATION.equals(e.getSQLState())) {
                throw new DuplicateKeyException("A unique key is already used.", e);
            }
            throw e;
        }
    }
}
