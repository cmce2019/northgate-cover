package com.northgate.policy.infrastructure.persistence.repository;

import com.northgate.policy.application.port.PolicyNumbers;
import com.northgate.policy.domain.model.PolicyNumber;
import jakarta.persistence.EntityManager;
import org.springframework.stereotype.Repository;

@Repository
class JpaPolicyNumbers implements PolicyNumbers {

    private final EntityManager entities;

    JpaPolicyNumbers(EntityManager entities) {
        this.entities = entities;
    }

    @Override
    public PolicyNumber next() {
        Object value = entities.createNativeQuery("select nextval('policy_number_seq')", Long.class)
                .getSingleResult();
        return PolicyNumber.of((Long) value);
    }
}
