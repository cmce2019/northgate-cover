package com.northgate.support;

import java.util.List;
import org.junit.jupiter.api.extension.AfterEachCallback;
import org.junit.jupiter.api.extension.BeforeEachCallback;
import org.junit.jupiter.api.extension.ExtensionContext;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;

/**
 * For tests that call use cases without a request through the filters: the agent {@code agent-a}, {@code Agent A}, is
 * logged in during each test, as after the security filter.
 */
public final class LoggedInAgent implements BeforeEachCallback, AfterEachCallback {

    @Override
    public void beforeEach(ExtensionContext context) {
        Jwt token = Jwt.withTokenValue("not-a-real-token")
                .header("alg", "RS256")
                .subject("agent-a")
                .claim("name", "Agent A")
                .build();
        SecurityContextHolder.getContext().setAuthentication(new JwtAuthenticationToken(token, List.of()));
    }

    @Override
    public void afterEach(ExtensionContext context) {
        SecurityContextHolder.clearContext();
    }
}
