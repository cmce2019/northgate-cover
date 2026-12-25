package com.northgate.quoting.application.service;

import com.northgate.quoting.application.port.CurrentAgent;
import com.northgate.quoting.domain.model.Agent;
import org.springframework.stereotype.Service;

@Service
public class GetCurrentAgent {

    private final CurrentAgent agent;

    GetCurrentAgent(CurrentAgent agent) {
        this.agent = agent;
    }

    public Agent get() {
        return new Agent(agent.id(), agent.name());
    }
}
