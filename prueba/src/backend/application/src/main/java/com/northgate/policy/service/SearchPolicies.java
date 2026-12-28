package com.northgate.policy.service;

import com.northgate.policy.model.PolicyStatus;
import com.northgate.policy.port.PolicySearchQuery;
import com.northgate.policy.port.PolicySort;
import com.northgate.policy.port.SortDirection;
import com.northgate.policy.result.PolicyPage;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class SearchPolicies {

    private final PolicySearchQuery policies;
    private final Clock clock;
    private final ZoneId zone;

    SearchPolicies(PolicySearchQuery policies, Clock clock, ZoneId zone) {
        this.policies = policies;
        this.clock = clock;
        this.zone = zone;
    }

    /**
     * @param text {@code null} for all
     * @param status {@code null} for all
     * @param sort {@code null} for newest first
     */
    @Transactional(readOnly = true)
    public PolicyPage search(
            String text, PolicyStatus status, PolicySort sort, SortDirection direction, int page, int size) {
        return policies.find(text, status, sort, direction, LocalDate.ofInstant(clock.instant(), zone), page, size);
    }
}
