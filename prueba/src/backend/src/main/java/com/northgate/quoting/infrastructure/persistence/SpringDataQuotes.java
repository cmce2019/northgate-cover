package com.northgate.quoting.infrastructure.persistence;

import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface SpringDataQuotes extends JpaRepository<QuoteEntity, UUID> {}
