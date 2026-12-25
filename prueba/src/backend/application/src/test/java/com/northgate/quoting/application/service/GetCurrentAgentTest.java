package com.northgate.quoting.application.service;

import static org.assertj.core.api.Assertions.assertThat;

import com.northgate.quoting.application.port.CurrentAgent;
import com.northgate.quoting.domain.model.Agent;
import org.junit.jupiter.api.Test;

class GetCurrentAgentTest {

    @Test
    void S22_AC2_the_agent_is_the_one_of_the_port() {
        CurrentAgent agent = new CurrentAgent() {
            @Override
            public String id() {
                return "agent-b";
            }

            @Override
            public String name() {
                return "Zoë Marsh";
            }
        };

        assertThat(new GetCurrentAgent(agent).get()).isEqualTo(new Agent("agent-b", "Zoë Marsh"));
    }
}
