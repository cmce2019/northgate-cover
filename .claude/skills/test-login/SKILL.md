---
name: test-login
description: Use when a test or a trial needs a logged-in agent, a token, two agents, an expired or ended session, or a stopped or restarted Keycloak, and when a login unexpectedly answers 200, 400, 404 or 503.
---
# Test with the login

Every copy has `agent-a` (Alba Marsh) and `agent-b` (Bruno Field), and its own passwords. Never print or commit a password or token. Login tests set `test.use({trace: 'off'})`.

By hand: agent `none` sends no token. After the path: JSON body or `''`, headers `Name:value`.

```bash
password=$(./run.sh agents | sed -n 's/^agent-b //p')
AGENT_PASSWORD=$password node .claude/skills/test-login/as-agent.mjs http://localhost:8080 agent-b GET '/api/v1/quotes?size=5'
```

Port: 8080 + `HARNESS_SLOT`. Copy of the checks: 18080 + slot, `NORTHGATE_VERIFY=1 ./run.sh agents`.

In Playwright, `prueba/tests/e2e/tests/login/login.ts` has:

- `test`: logged in as Alba Marsh
- `passwordsOf(url)`, `login(url, agent, password)`, `authorization(url, agent)`
- `sessionOf(url, agent)`: a second agent, in its own `browser.newContext()`
- `LoginPage`: each step

## Traps

- A wrong password answers 200 with the form, a correct one 302.
- Two quick wrong passwords lock the agent for a minute: try one.
- A renewal token used twice ends the session.
- `page.clock` does not move Keycloak's clock.
- Restarting Keycloak ends every session. Wait for 200 from `/auth/realms/northgate/.well-known/openid-configuration`; `/auth/realms/northgate` is always 404.
- No administrator or password grant, on purpose.
