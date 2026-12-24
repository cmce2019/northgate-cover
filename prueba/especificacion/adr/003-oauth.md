# ADR-003: OAuth 2.0 and OpenID Connect

**Status:** accepted

## Context

Authentication is out of scope for the client, but NFR1 needs a reliable author and R07 needs two different people. **This is a deliberate addition.**

## Decision

Authorization Code with PKCE. Keycloak locally, one role `agent`. The API only validates tokens. It is built after R01-R07, in three stories: E18 (Keycloak), E19 (the page) and E04 (the API). Until then the agent is a configuration value of the API, never something the request says.

## Rejected

| Option | Why |
|---|---|
| Own login | Storing passwords is a risk with no benefit here |
| Header with the agent name | Anyone can write any name, and it would look like proof |
| Entra ID locally | A reviewer would need a tenant |
| Building it first | It would delay the requirements the client asked for |

## Consequences

- Changing provider is configuration. The API reads `sub`, `name` and a flat claim `roles`
- Keycloak has its database in memory: nothing to keep or migrate, but a restart ends all sessions
- The token is in the memory of the browser, so a reload asks Keycloak again
- At level 1 a review as another agent needs a restart with another agent

## Reconsider when

Tokens must not reach the browser: use a backend-for-frontend.
