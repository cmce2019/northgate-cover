package com.northgate.quoting.service;

import com.northgate.shared.Agent;
import com.northgate.shared.CurrentAgent;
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
