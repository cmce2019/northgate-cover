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

Identity comes from OpenID Connect, locally Keycloak. Never write login pages, password storage, or creation
or parsing of tokens.

Angular uses Authorization Code with PKCE, as a public client, and sends the token as Bearer only to `/api`.

## Backend

- Spring Security resource server without session: validate signature, issuer, audience and expiry.
- Only health is public. All else needs the role `agent`.
- Take the agent from the port `CurrentAgent`, never from the request.
- `sub` is the identity, the name only display. Nobody reviews their own quote.
- `401` and `403` use the standard format. Never log tokens.
- CORS stays closed: Nginx serves one origin.

## Frontend

- Provider-neutral OpenID Connect library.
- Tokens only in memory, never in `localStorage`.
- Route guards are not security: the API decides.

## Local

- Keycloak imports its realm at startup, with two demo agents: `./run.sh agents` shows their passwords.

Missing, expired or wrong token: `401`. Missing role: `403`.
