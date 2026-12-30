# Run the application and its tests

- Start it with `./run.sh`, which needs only Docker. Check it with `./verify.sh`.
- For the task, the decisions and the corrections, see the [main README](../../README.md).
- Run every command from the root folder of the repository. They were tried on macOS, and `./run.sh` and `./verify.sh` also on Ubuntu 24.04. Windows was not tried.

## What each folder contains

| Folder | Content |
|---|---|
| `prueba/ENUNCIADO.md` | The assignment, unchanged |
| `prueba/especificacion/` | Requirements, design, decisions, stories, and the contract of the API |
| `prueba/src/backend/` | The Java API, divided into Maven modules. Its [README](backend/README.md) is about the logs |
| `prueba/src/frontend/` | The Angular page |
| `prueba/src/keycloak/` | The login server, added by this project |
| `prueba/tests/` | All tests of the application: see [Run the tests](#run-the-tests) |

## Start here: 10 minutes

The first build takes extra time, which is not in these minutes.

1. Make sure that Docker runs. In the root folder, run `./run.sh demo` and then `./run.sh agents`.
2. Open `http://localhost:8080` and log in as `agent-a`. Create a quote, issue it, and endorse the policy.
3. Read three files: [`spec.md`](../especificacion/spec.md) for what was asked and assumed, [`Policy.java`](backend/domain/src/main/java/com/northgate/policy/model/Policy.java) for the rules of the money, and [`ai-log.md`](../especificacion/ai-log.md) for how the AI was corrected.

## How to run the tests

### Required programs

| To | Needs |
|---|---|
| Run (`./run.sh`) | Only Docker: Engine 25 or later, and the Compose plugin. Tried with Engine 29.5.2 and Compose 5.8.1 |
| Verify (`./verify.sh`) and correct the format | Also JDK 25 and Node 24 (24.15 or later), as in the images, and `openssl`, which macOS and Ubuntu have. Maven is not needed: `mvnw` downloads it. The browser tests download Chromium |

On Linux `./verify.sh` also needs the font Roboto (package `fonts-roboto`) and the libraries of Chromium: in `prueba/tests/e2e`, run `npm ci` and then `npx playwright install-deps chromium`. `./verify.sh cluster` also needs `kind` 0.33, `kubectl` and `helm`.

### Start the backend and the frontend together

1. Make sure that Docker runs.
2. Build and start everything: database, two API instances, Keycloak and Nginx. The first time takes longer.

   ```sh
   ./run.sh
   ./run.sh agents
   ```

3. Open `http://localhost:8080` and log in as `agent-a`, with the password that `./run.sh agents` printed. The header says `Working as Alba Marsh`.

No configuration is needed. `run.sh` creates the passwords of the database and of the two demo agents in `.local/`, which Git ignores.

### See it with data

```sh
./run.sh demo
```

This starts the application and adds 23 policies and 31 quotes with invented names: every status, changes, refunds, a scheduled change, and three quotes that wait for the other agent. Start with `Pebble Bay Outfitters`. It works only in a copy without quotes, and only `./run.sh reset` removes the data. The dates count from today and then stay: after a month the quotes have expired.

### Review a quote as another agent

An agent cannot review a quote that they created. There are two demo agents: `agent-a` is Alba Marsh and `agent-b` is Bruno Field. `./run.sh agents` shows their passwords.

1. Log in as `agent-a`. Create a quote for a Restaurant with an insured value of `600000.00`. It waits for review. The page says `You created this quote, so another agent must review it.`
2. Select `Log out` and log in as `agent-b`. The header then says `Working as Bruno Field`.
3. Open the quote again (menu `Quotes`), write a comment and select `Approve`. The quote is `Ready`, and you can issue the policy.

### Search and logs

The page `Policies` searches by part of a business name or policy number, and filters by status.

Each change of a quote or a policy leaves a line in the log of the API. How to see it, `./logs.sh` and three examples: [the logs](backend/README.md#logs).

### Stop or delete

Stop the application and keep its data:

```sh
./run.sh stop
```

Delete its containers, its data and the images built for it:

```sh
./run.sh reset
```

### Run the tests

This runs the architecture, backend, frontend and browser tests. It starts its own copy of the application on port 18080 and removes it at the end. It takes a long time.

```sh
./verify.sh
```

`./verify.sh cluster` runs only the tests with a cluster, which `./verify.sh` shows as skipped. It takes about 40 minutes on the Mac, calculated.

One part at a time. These have no browser tests:

```sh
./verify.sh architecture
./verify.sh backend
./verify.sh frontend
```

| Folder | Tests |
|---|---|
| `prueba/tests/frontend/` | Unit tests of the Angular code (`*.spec.ts`). Their `node_modules` is a link in Git to the packages of the page: without it they fail with many `Cannot find module '@angular/…'` errors. On Windows Git makes it only with `core.symlinks` turned on: without it these tests do not start. A clone without the link gets it with `git config core.symlinks true` and then `git checkout -- prueba/tests/frontend/node_modules`. Windows may also need Developer Mode. Nobody has tried this on Windows |
| `prueba/tests/` | Unit tests of the Java code (`unit/`), integration tests, also of the database (`integration/`), with the acceptance tests of the backend (`integration/com/northgate/acceptance/`), checks of the architecture rules (`architecture/`), tests with Playwright of the pages, the scripts and this README (`e2e/`), and patches that each break an architecture rule, to prove that its check fails (`evals/`). `./verify.sh` does not apply the patches |

### Git hooks

Activate them once in your clone. They work in every worktree:

```sh
git config core.hooksPath .githooks
```

- A commit checks the format of the staged Java files in `prueba/src/`, `prueba/tests/unit/` and `prueba/tests/integration/`, without `acceptance/`, and of the staged Angular files in `prueba/src/` and `prueba/tests/frontend/`, with their lint rules.
- A push runs `./verify.sh`, and nothing is pushed if it fails.

### Correct the format

```sh
(cd prueba/src/backend && ./mvnw -Pquality spotless:apply)
(cd prueba/src/frontend && npm ci && npm run format)
```

## The pages

The data in the pictures is invented.

![A quote of a restaurant for 600,000 euros, approved by Bruno Field, with the button to issue the policy](../../extras/docs/screenshots/quote.png)

![A policy with its premium in force, a scheduled version, its premium movements and the forms to endorse and cancel](../../extras/docs/screenshots/policy.png)

## Observations

### Known limits

- An endorsement can raise a policy above the review thresholds without a review, because R07 covers only quotes.
- A scheduled endorsement cannot be undone. Until its date, no change with an earlier date is possible, except a cancellation, which reverses it.
- After a logout, an access token that somebody copied works up to 6 minutes more: it lasts 5 minutes, and the API allows 1 minute because clocks can differ.
- All users behind one internet address share the limit of 50 requests per second, with short bursts allowed.
- Search ignores case but not accents.
- The backend connects to PostgreSQL as `northgate_app`. It owns no table, deletes nothing and cannot change a premium movement. The owner of the database still could.
- `./verify.sh` has passed on the development machine and, on 2026-12-26, in a container with Ubuntu 24.04. The workflow [`verify.yaml`](../../.github/workflows/verify.yaml) is there to run it on GitHub for each push to a branch and each pull request. On 2026-12-27 its jobs `verify`, `verify-arm64` and `publish` were green there for `main` at `9d6f451`. Sonar analysed pull requests, such as the ones of S16 and S23. Its result there only informs.
- [`hld.md`](../especificacion/hld.md#accepted-limits-and-risks) lists the other accepted limits.

### What is not in this delivery

This was cut. [What stays out](../especificacion/spec.md#what-stays-out) says what each one would need.

- An agent cannot undo a scheduled endorsement.
- A large endorsement needs no second agent. Only quotes are reviewed.
- A quote has no number, and you cannot search the quotes. The search of policies finds your text only as you type it, not the same words in another order.
- While five saves wait for a lock, the preview of a change can wait 2 seconds and get `503`. Nothing is lost.
- `Log out` has three gaps. It fails in one tab if you open the application in another tab while the login server asks if you want to log out. A reload or a closed tab just after `Log out` can leave the session open, for up to 30 minutes without use. After `Your session has ended`, the application can open again without a password.
- No check looks for vulnerable versions of the libraries, and there are no metrics.
- The complete application on AKS is not built, neither as one environment nor as two.

### What is done

A story is done when the history of `main` has a commit that starts with its ID, such as `S14: `. The rest is in the [Priorities](../especificacion/spec.md#priorities) of `spec.md`, and each story in [`stories/`](../especificacion/stories/).
