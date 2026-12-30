# ADR-003: OAuth 2.0 and OpenID Connect

**Accepted, a deliberate addition.** Authorization Code with PKCE, Keycloak, one role `agent`. The API only validates tokens.

**Why:** login is out of scope, but NFR1 needs a reliable author and R07 two people.

| Rejected | Why |
|---|---|
| Own login | Storing passwords is a risk |
| Header with the agent name | Anyone can write any name |
| Entra ID locally | A reviewer would need a tenant |

**Cost:** a restart of Keycloak ends all sessions.

**Reconsider when** tokens must not reach the browser: a backend-for-frontend.
