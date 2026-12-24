package com.northgate.app;

import com.northgate.quoting.application.port.CurrentAgent;
import org.springframework.stereotype.Component;

/**
 * The agent until there is a login. It never reads the request, because an unverified header would look like proof.
 */
@Component
class ConfiguredAgent implements CurrentAgent, com.northgate.policy.application.port.CurrentAgent {

    private final NorthgateProperties.Agent agent;

    ConfiguredAgent(NorthgateProperties properties) {
        this.agent = properties.agent();
    }

    @Override
    public String id() {
        return agent.id();
    }

    @Override
    public String name() {
        return agent.name();
    }
}
