package com.northgate.quoting.jpa;

import com.northgate.quoting.entity.QuoteEntity;
import jakarta.persistence.LockModeType;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

interface SpringDataQuotes extends JpaRepository<QuoteEntity, UUID> {

    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select q from QuoteEntity q where q.id = :id")
    Optional<QuoteEntity> findForUpdate(@Param("id") UUID id);
}
