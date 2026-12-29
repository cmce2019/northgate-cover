package com.northgate.policy.service;

import com.northgate.policy.model.Agent;
import com.northgate.policy.model.MovementId;
import com.northgate.policy.model.Policy;
import com.northgate.policy.model.PolicyId;
import com.northgate.policy.model.PolicyNumber;
import com.northgate.policy.port.CurrentAgent;
import com.northgate.policy.port.IdGenerator;
import com.northgate.policy.port.PolicyNumbers;
import com.northgate.quoting.contract.ConvertedQuote;
import java.time.Instant;
import java.util.function.BiFunction;
import org.springframework.stereotype.Component;

/** Makes a new policy, with its ID, its number and its author. It saves nothing. */
@Component
class PolicyFactory {

    private final PolicyNumbers numbers;
    private final IdGenerator ids;
    private final CurrentAgent agent;

    PolicyFactory(PolicyNumbers numbers, IdGenerator ids, CurrentAgent agent) {
        this.numbers = numbers;
        this.ids = ids;
        this.agent = agent;
    }

    /** @param quote gives the quote for the new ID and number. It may change the quote, and that is visible where this is called */
    Policy create(Instant now, BiFunction<PolicyId, PolicyNumber, ConvertedQuote> quote) {
        var id = new PolicyId(ids.newId());
        PolicyNumber number = numbers.next();
        ConvertedQuote converted = quote.apply(id, number);
        var author = new Agent(agent.id(), agent.name());
        return Policy.issueFrom(id, number, converted, author, now, () -> new MovementId(ids.newId()));
    }
}
