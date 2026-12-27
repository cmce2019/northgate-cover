package com.northgate.quoting.infrastructure.web.controller;

import com.northgate.quoting.application.service.GetCurrentAgent;
import com.northgate.quoting.infrastructure.web.response.QuoteResponse.AgentResponse;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
class CurrentAgentController {

    private final GetCurrentAgent currentAgent;

    CurrentAgentController(GetCurrentAgent currentAgent) {
        this.currentAgent = currentAgent;
    }

    /** Never kept by a browser: another request can come from another agent. */
    @GetMapping("/api/v1/agent")
    ResponseEntity<AgentResponse> get() {
        var agent = currentAgent.get();
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(new AgentResponse(agent.id(), agent.name()));
    }
}
