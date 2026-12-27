package com.northgate.policy.application.command;

import com.northgate.shared.Money;
import java.time.LocalDate;
import java.util.UUID;

/** A change that is only looked at, so without a key. */
public record PreviewEndorsementCommand(
        UUID policyId, Money insuredValue, LocalDate effectiveDate, String reason, long expectedRevision) {}
