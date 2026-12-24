package com.northgate.policy.infrastructure.web;

import jakarta.validation.constraints.NotNull;
import java.util.UUID;

/** {@code IssuePolicyRequest} in the contract. */
record IssuePolicyRequest(@NotNull UUID quoteId) {}
