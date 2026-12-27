package com.northgate.quoting.controller;

import com.northgate.quoting.response.QuoteResponse.AgentResponse;
import com.northgate.quoting.service.GetCurrentAgent;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping(path = "/agent", version = "1")
class CurrentAgentController {

    private final GetCurrentAgent currentAgent;

    CurrentAgentController(GetCurrentAgent currentAgent) {
        this.currentAgent = currentAgent;
    }

    /** Never kept by a browser: another request can come from another agent. */
    @GetMapping
    ResponseEntity<AgentResponse> get() {
        var agent = currentAgent.get();
        return ResponseEntity.ok()
                .cacheControl(CacheControl.noStore())
                .body(new AgentResponse(agent.id(), agent.name()));
    }
}
