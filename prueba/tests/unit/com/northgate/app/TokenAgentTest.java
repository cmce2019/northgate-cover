package com.northgate.app;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.springframework.security.authentication.TestingAuthenticationToken;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;

/** The agent of the request, as the security filter leaves its token. */
class TokenAgentTest {

    private final TokenAgent agent = new TokenAgent();

    @AfterEach
    void logOut() {
        SecurityContextHolder.clearContext();
    }

    private static void logIn(String sub, String name) {
        Jwt token = Jwt.withTokenValue("not-a-real-token")
                .header("alg", "RS256")
                .subject(sub)
                .claim("name", name)
                .build();
        SecurityContextHolder.getContext().setAuthentication(new TestingAuthenticationToken(token, null));
    }

    @Test
    void NFR1_AC3_the_id_is_the_sub_and_the_name_is_the_name_of_the_token_of_each_request() {
        logIn("sub-of-alba", "Alba Marsh");
        assertThat(agent.id()).isEqualTo("sub-of-alba");
        assertThat(agent.name()).isEqualTo("Alba Marsh");

        logIn("sub-of-bruno", "Bruno Field");
        assertThat(agent.id()).isEqualTo("sub-of-bruno");
        assertThat(agent.name()).isEqualTo("Bruno Field");
    }

    @Test
    void NFR1_AC3_without_a_token_there_is_no_author() {
        logIn("sub-of-alba", "Alba Marsh");
        assertThat(agent.id()).isEqualTo("sub-of-alba");

        SecurityContextHolder.clearContext();

        assertThatThrownBy(agent::id).isInstanceOf(IllegalStateException.class);
        assertThatThrownBy(agent::name).isInstanceOf(IllegalStateException.class);
    }
}
