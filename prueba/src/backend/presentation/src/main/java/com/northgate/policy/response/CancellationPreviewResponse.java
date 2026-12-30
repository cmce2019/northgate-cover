package com.northgate.policy.response;

import com.northgate.policy.result.CancellationPreview;
import java.time.LocalDate;
import java.util.List;

/** {@code CancellationPreview} in the contract. {@code lastDayWithCover} is always written, also when it is null. */
public record CancellationPreviewResponse(
        LocalDate effectiveDate,
        long daysRemaining,
        long daysInTerm,
        LocalDate lastDayWithCover,
        String refund,
        List<Reversal> reversals,
        String total) {

    public CancellationPreviewResponse {
        reversals = List.copyOf(reversals);
    }

    public static CancellationPreviewResponse of(CancellationPreview preview) {
        return new CancellationPreviewResponse(
                preview.effectiveDate(),
                preview.daysRemaining(),
                preview.daysInTerm(),
                preview.lastDayWithCover(),
                preview.refund().toString(),
                Reversal.of(preview.reversals()),
                preview.total().toString());
    }
}
