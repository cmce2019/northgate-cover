# Run the application and its tests

- Start it with `./run.sh`, which needs only Docker. Check it with `./verify.sh`.
- Run every command from the root folder. Tried on macOS. On Ubuntu 24.04 only `./run.sh` and `./verify.sh`. Not on Windows.

| Folder | Content |
|---|---|
| `prueba/especificacion/` | Requirements, design, decisions and the contract of the API |
| `prueba/src/backend/` | The Java API. Its [README](backend/README.md) is about the logs |
| `prueba/src/frontend/` | The Angular page |
| `prueba/src/keycloak/` | The login server |

## How to run the tests

| To | Needs |
|---|---|
| Run | Docker Engine 25 or later, with the Compose plugin |
| Verify | Also JDK 25, Node 24 (24.15 or later) and `openssl` |

On Linux, `./verify.sh` also needs the package `fonts-roboto` and, in `prueba/tests/e2e`, `npm ci` and `npx playwright install-deps chromium`.

### Start the backend and the frontend together

```sh
./run.sh
./run.sh agents
```

Open `http://localhost:8080` and log in as `agent-a`, with the password that the second command prints.

| Command | Does |
|---|---|
| `./run.sh demo` | Starts, and adds 23 policies and 31 quotes. Only in a copy without quotes |
| `./run.sh stop` | Stops, and keeps the data |
| `./run.sh reset` | Deletes the containers, the data and the images |

### Review a quote as another agent

An agent cannot review their own quote.

1. As `agent-a` (Alba Marsh), create a quote for a Restaurant with an insured value of `600000.00`. It waits for review.
2. Select `Log out` and log in as `agent-b` (Bruno Field).
3. Open the quote from `Quotes`, write a comment and select `Approve`. Now you can issue the policy.

### Run the tests

All tests. The ones of the browser use a temporary copy, on port 18080:

```sh
./verify.sh
```

Or one part: `./verify.sh architecture`, `backend`, `frontend` or `browser`.

| Folder in `prueba/tests/` | Tests |
|---|---|
| `unit/` | Java, without database |
| `integration/` | Java with PostgreSQL. In `acceptance/`, only through the API |
| `architecture/` | Rules between layers and modules |
| `frontend/` | Angular |
| `e2e/` | Playwright, on the running application |
| `evals/` | Patches that break a rule, to prove that its check fails. `./verify.sh` does not apply them |

If the Angular tests say `Cannot find module '@angular/…'`, the link `prueba/tests/frontend/node_modules` is missing:

```sh
git config core.symlinks true
git checkout -- prueba/tests/frontend/node_modules
```

### Format and Git hooks

```sh
(cd prueba/src/backend && ./mvnw -Pquality spotless:apply)
(cd prueba/src/frontend && npm ci && npm run format)
git config core.hooksPath .githooks
```

The last one turns on the hooks: format at each commit, `./verify.sh` at each push.

## The pages

The data is invented.

![A quote of a restaurant for 600,000 euros, approved by Bruno Field, with the button to issue the policy](screenshots/quote.png)

![A policy with its premium in force, a scheduled version, its premium movements and the forms to endorse and cancel](screenshots/policy.png)

## Observations

The limits are in two lists: [what is not built](../especificacion/spec.md#what-stays-out) and [accepted limits and risks](../especificacion/hld.md#accepted-limits-and-risks). The main ones:

- A scheduled endorsement cannot be undone. Until its date, only a cancellation can have an earlier date.
- Only quotes are reviewed, not large endorsements.
- `Log out` has gaps: a copied access token works up to 6 minutes more, and a reload just after it can leave the session open, up to 30 minutes without use.
- A quote sent again after a lost answer is stored twice, and a withdrawn login key stays trusted until the API restarts or meets an unknown key.
- No check looks for vulnerable libraries, and there are no metrics.
