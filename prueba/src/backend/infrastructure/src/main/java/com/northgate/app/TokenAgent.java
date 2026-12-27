package com.northgate.app;

import com.northgate.quoting.application.port.CurrentAgent;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.stereotype.Component;

/**
 * The agent of the access token, which the security filter has verified. Nothing else that a request says is read.
 */
@Component
class TokenAgent implements CurrentAgent, com.northgate.policy.application.port.CurrentAgent {

    @Override
    public String id() {
        return token().getSubject();
    }

    @Override
    public String name() {
        return token().getClaimAsString("name");
    }

    private static Jwt token() {
        Authentication authentication = SecurityContextHolder.getContext().getAuthentication();
        if (authentication != null && authentication.getPrincipal() instanceof Jwt token) {
            return token;
        }
        // Nobody may sign a change without a name.
        throw new IllegalStateException("No agent: the request has no access token");
    }
}
