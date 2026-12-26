---
name: test-login
description: Use when a test or a trial needs a logged-in agent, a token, two agents, an expired or ended session, or a stopped or restarted Keycloak, and when a login unexpectedly answers 200, 400, 404 or 503.
---
# Test with the login

Two demo agents exist in every copy: `agent-a` (Alba Marsh) and `agent-b` (Bruno Field). Each copy has its own passwords. Never print or commit a
password or a token, also not in a failure message: compare them as booleans. A file that uses them
starts with `test.use({trace: 'off'})`, as `login-server.spec.ts` does, because a trace keeps every request.

## One request by hand

```bash
password=$(./run.sh agents | sed -n 's/^agent-b //p')
AGENT_PASSWORD=$password node .claude/skills/test-login/as-agent.mjs http://localhost:8080 agent-b GET '/api/v1/quotes?size=5'
```

The port is 8080 + `HARNESS_SLOT`. For the copy of the checks it is 18080 + slot, with `NORTHGATE_VERIFY=1 ./run.sh agents`. `none` in place of the agent sends no token.
After the path you can give a JSON body, `''` for none, and headers such as `Idempotency-Key:<uuid>`.

## In a Playwright test

Do not write the login again. Everything is in `prueba/tests/e2e/tests/login/login.ts`:

| You need | Use |
|---|---|
| Passwords of the copy under test | `await passwordsOf(url)` |
| Tokens of an agent | `await login(url, 'agent-a', passwords['agent-a'])` |
| Two agents | One `login` for each. In a browser, one `browser.newContext()` for each: tabs of one context share the session |
| Who a token belongs to | `verifiedClaims(url, tokens.access)`, `expectAccessToken` |
| A renewed token | `renew(url, tokens)`. Keep the new one |
| A dead session | Use one renewal token twice: both that token and the newest one get 400 |
| A logout | `const page = new LoginPage(url)`, give it to `login`, then `page.logout({id_token_hint: tokens.id, post_logout_redirect_uri: url + '/'})` answers 302. That alone proves nothing: `renew` must then give 400 |
| Time that passes | `page.clock` in the browser. Never wait 5 or 30 minutes. The clock of Keycloak does not move with it |
| Keycloak stopped or started again | `docker stop` or `docker restart` of the container, only in `errors/own-copy.spec.ts`: every other test uses the shared copy |

## Traps

- **A wrong password answers 200**, with the form again. A login that works answers 302.
- **Two wrong passwords, one right after the other, lock that agent for a while**, and then the right password gets the form too. Test wrong passwords with one
  attempt, or with a name that does not exist, and never in a shared copy with several workers.
- After `docker restart` Keycloak needs about 15 s, and **every session is gone**: old renewal tokens get 400. Wait for
  `/auth/realms/northgate/.well-known/openid-configuration` to answer 200. `/auth/realms/northgate` is always 404 from outside.
- There is no administrator and no password grant, on purpose. Do not add one for a test.
- A token names the address of its own copy, so it is not valid in another one.
- A session lives in the browser context, not in the tab. A new tab after a logout is the proof that the logout worked.
