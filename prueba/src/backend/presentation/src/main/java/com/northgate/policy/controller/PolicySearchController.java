package com.northgate.policy.controller;

import com.northgate.policy.request.PolicySearchRequest;
import com.northgate.policy.response.PolicyPageResponse;
import com.northgate.policy.service.SearchPolicies;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(path = "/policies", version = "1")
class PolicySearchController {

    private final SearchPolicies searchPolicies;

    PolicySearchController(SearchPolicies searchPolicies) {
        this.searchPolicies = searchPolicies;
    }

    @GetMapping
    PolicyPageResponse search(@Valid PolicySearchRequest request) {
        return PolicyPageResponse.of(searchPolicies.search(
                request.q(), request.status(), request.sort(), request.direction(), request.page(), request.size()));
    }
}
