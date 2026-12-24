package com.northgate.quoting.jpa;

import com.northgate.quoting.entity.QuoteEntity;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;

interface SpringDataQuotes extends JpaRepository<QuoteEntity, UUID> {}
