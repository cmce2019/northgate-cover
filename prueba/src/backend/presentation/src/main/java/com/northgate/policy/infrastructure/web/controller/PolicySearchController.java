package com.northgate.policy.infrastructure.web.controller;

import com.northgate.policy.application.service.SearchPolicies;
import com.northgate.policy.infrastructure.web.request.PolicySearchRequest;
import com.northgate.policy.infrastructure.web.response.PolicyPageResponse;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
class PolicySearchController {

    private final SearchPolicies searchPolicies;

    PolicySearchController(SearchPolicies searchPolicies) {
        this.searchPolicies = searchPolicies;
    }

    @GetMapping("/api/v1/policies")
    PolicyPageResponse search(@Valid PolicySearchRequest request) {
        return PolicyPageResponse.of(
                searchPolicies.search(request.q(), request.status(), request.page(), request.size()));
    }
}
