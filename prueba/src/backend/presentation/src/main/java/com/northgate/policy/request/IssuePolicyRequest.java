package com.northgate.policy.infrastructure.web.request;

import jakarta.validation.constraints.NotNull;
import java.util.UUID;

/** {@code IssuePolicyRequest} in the contract. */
public record IssuePolicyRequest(@NotNull UUID quoteId) {}
