package com.northgate.policy.application.service;

import com.northgate.policy.application.port.PolicySearchQuery;
import com.northgate.policy.application.result.PolicyPage;
import com.northgate.policy.domain.model.PolicyStatus;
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
     */
    @Transactional(readOnly = true)
    public PolicyPage search(String text, PolicyStatus status, int page, int size) {
        return policies.find(text, status, LocalDate.ofInstant(clock.instant(), zone), page, size);
    }
}
