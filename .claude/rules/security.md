---
paths:
  - "prueba/src/backend/**/security/**"
  - "prueba/src/backend/**/application*.y*ml"
  - "prueba/src/frontend/src/app/core/**"
  - "prueba/tests/frontend/core/**"
  - "**/compose*.yaml"
  - "**/keycloak/**"
---
# Security

Identity is delegated to an OpenID Connect provider. Locally it is Keycloak in Docker. Never write login
pages, password storage, token creation or token parsing.

## Flow

1. Angular uses Authorization Code with PKCE, as a public client without a secret.
2. Keycloak authenticates the agent and issues a short-lived access token.
3. Angular sends it as a Bearer token, only to `/api`.
4. The API is a resource server: it only validates tokens and keeps no session.

## Backend

- Use the Spring Security resource server. Validate signature, issuer, audience and expiry.
- Deny by default. Public: health check only. Everything else requires the `agent` role, the only role.
- Use cases get the agent from a `CurrentAgent` port in `application`. Its adapter reads the token.
  Never take the agent from a body, parameter or custom header.
- Store the subject (`sub`) as the agent's identity and the name for display.
- The reviewer of a quote must have a different `sub` from its creator.
- `401` and `403` use the standard error format. Never log tokens.
- CORS stays closed: Nginx serves the app, the API and Keycloak from one origin.

## Frontend

- Use a certified, provider-neutral OpenID Connect library, not one specific to Keycloak.
- Keep tokens in memory, never in `localStorage`.
- Route guards improve navigation. They are not security: the API decides.

## Local environment

- Keycloak imports its realm at startup: client, `agent` role and two demo agents.
- Demo credentials exist only in the local realm and are listed in the README.
- Provider settings are configuration, so changing provider does not change use cases or domain.

## Tests

- No token, expired, wrong signature, wrong issuer, wrong audience: `401`. Missing role: `403`.
- A test lists every endpoint and fails if one, except health, answers without a token.
- An agent cannot review their own quote.
- One browser test logs in through Keycloak. API tests use Spring Security's test tokens.
