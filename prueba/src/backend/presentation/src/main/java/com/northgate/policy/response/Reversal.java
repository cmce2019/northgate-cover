package com.northgate.policy.response;

import com.northgate.policy.model.PremiumMovement;
import java.time.LocalDate;
import java.util.List;

/** A movement that a change would add to take back a later endorsement. */
record Reversal(LocalDate effectiveDate, String amount) {

    static List<Reversal> of(List<PremiumMovement> movements) {
        return movements.stream()
                .map(movement ->
                        new Reversal(movement.effectiveDate(), movement.amount().toString()))
                .toList();
    }
}
