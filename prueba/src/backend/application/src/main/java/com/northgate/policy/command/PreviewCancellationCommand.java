package com.northgate.policy.command;

import java.time.LocalDate;
import java.util.UUID;

/** A cancellation that is only looked at, so without a key. */
public record PreviewCancellationCommand(
        UUID policyId, LocalDate effectiveDate, String reason, long expectedRevision) {}
