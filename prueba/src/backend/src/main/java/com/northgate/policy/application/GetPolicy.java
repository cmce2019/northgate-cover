package com.northgate.policy.application;

import com.northgate.policy.domain.Policy;
import com.northgate.policy.domain.PolicyId;
import com.northgate.policy.domain.PolicyNotFound;
import com.northgate.policy.domain.PolicyRepository;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class GetPolicy {

    private final PolicyRepository policies;
    private final Clock clock;
    private final ZoneId zone;

    GetPolicy(PolicyRepository policies, Clock clock, ZoneId zone) {
        this.policies = policies;
        this.clock = clock;
        this.zone = zone;
    }

    @Transactional(readOnly = true)
    public PolicyDetails byId(UUID id) {
        Policy policy = policies.findById(new PolicyId(id)).orElseThrow(PolicyNotFound::new);
        return PolicyDetails.of(policy, LocalDate.ofInstant(clock.instant(), zone));
    }
}
