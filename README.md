# Technical Assessment — Submission

**TL;DR**

- Northgate Cover: agents quote, issue, endorse and cancel small business policies. Java and Spring Boot, Angular, PostgreSQL.
- Start it with `./run.sh`, which needs only Docker. Check it with `./verify.sh`. See [How to run the tests](#how-to-run-the-tests).
- Agents log in, and each change keeps the agent who made it. The known limits are in [Observations](#observations).

This repository is your submission. Fill in this README, the questionnaire answers, and the technical exercise, then send us the repository URL.

## Start here: 10 minutes

The first build takes extra time, which is not in these minutes.

1. Make sure that Docker runs. In the root folder, run `./run.sh demo` and then `./run.sh agents`.
2. Open `http://localhost:8080` and log in as `agent-a`. Create a quote, issue it, and endorse the policy.
3. Read three files of the design: [`spec.md`](prueba/especificacion/spec.md) for what was asked and assumed, [`Policy.java`](prueba/src/backend/domain/src/main/java/com/northgate/policy/model/Policy.java) for the rules of the money, and [`ai-log.md`](prueba/especificacion/ai-log.md) for how the AI was corrected.

### What each folder contains

From the client's package. The names and places are unchanged:

| Folder | Content |
|---|---|
| `cuestionario/` | The questionnaire |
| `prueba/ENUNCIADO.md` | The assignment, unchanged |
| `prueba/especificacion/` | Requirements, design, decisions, stories, and the contract of the API |
| `prueba/src/backend/` | The Java API, divided into Maven modules. Its [README](prueba/src/backend/README.md) is about the logs |
| `prueba/src/frontend/` | The Angular page |
| `prueba/tests/` | All tests of the application: see [Run the tests](#run-the-tests) |

Added by this project. `./run.sh` needs only the first one of them. The three in `extras/` were in the root before, so older documents and commits name them there:

| Folder | Content |
|---|---|
| `prueba/src/keycloak/` | The login server. It is ours, although it is inside `prueba/` |
| `extras/deploy/` | Kubernetes and Argo CD, for the environments in [Where it runs](#where-it-runs). Start with [`extras/README.md`](extras/README.md) |
| `extras/infra/` | Terraform for Azure |
| `extras/docs/` | The screenshots of this README |
| `.github/`, `.githooks/`, `.claude/` | The checks and the delivery on GitHub, the Git hooks, and the setup of the AI agents |

## Where it runs

| Environment | Command | Where it runs | Cost |
|---|---|---|---|
| Local copy, to try something out | `./run.sh` | Docker Compose on your machine | Nothing |
| Development, what is merged into `main` | `extras/deploy/environment.sh create dev` | A local cluster | Nothing |
| Production, the released version | First [create AKS](extras/infra/aks/README.md), then `extras/deploy/aks/aks.sh create` | The page on your machine, API and database in Azure | **6 to 8 USD a day until AKS is deleted** |
| Production only on your machine, the way back if AKS does not work | `extras/deploy/environment.sh create prod` | A local cluster | Nothing |

**`extras/deploy/aks/aks.sh delete` does not delete AKS.** It costs money until you [delete AKS](extras/infra/aks/README.md#delete) too.

You need only the first one. How long each one takes, how to delete it, Kubernetes, Azure, and what was seen on AKS: [`extras/README.md`](extras/README.md).

## Before you start

- **The repository will be public.** Do not include any confidential information, in particular nothing that belongs to your current or previous employers.
- **Do not include your CV** or personal data (phone, address, national ID). Your CV is sent to us separately.
- **AI use.** The questionnaire is solved individually and without AI tools. The technical exercise requires AI tools, working from a specification. Declare what you used in the sections below.
- You are responsible for everything you deliver. In the interview you will be asked to explain it.

## What to deliver and where

| Part | Where | Indicative time |
|------|-------|-----------------|
| Questionnaire (16 scenarios) | Answers go in `cuestionario/respuestas.md`; the scenarios are in `cuestionario/PREGUNTAS.md` | 2-3 hours |
| Technical exercise | Statement in `prueba/ENUNCIADO.md`; your specification in `prueba/especificacion/`, backend code in `prueba/src/backend/`, frontend code in `prueba/src/frontend/`, tests in `prueba/tests/` | about 4 hours |
| This README | Complete every section below | included above |
| **Total** | | **about 6-7 hours** |

Use your own pace: commit as you work. Your commit history is part of what we read.

---

## AI tools used

List every AI tool you used (name, model or version if known) and for what: specification, code, tests, questionnaire, review.

The evidence is the commit history, [`ai-log.md`](prueba/especificacion/ai-log.md) and the setup in `.claude/`.

| Tool and model | For what |
|---|---|
| Claude Code | The agents, with the rules, commands, skills and hooks in `.claude/`. A harness (`harness.json`) builds each story in its own worktree |
| Claude Opus 5.6 | Co-author of commits of the specification, of the acceptance tests and evals, of the setup in `.claude/` and `AGENTS.md`, of this README, and of some application code: corrections of the page in S23 and the database indexes of S24. Also of a change of `verify.sh` |
| Claude Sonnet 5.6 | Co-author of most commits of the application code and its unit tests, of commits of the scripts and `compose.yaml`, and of some of the specification |
| AI reviewers, apart from the agent that built | Review of the specification and of the code, with the running application. The history does not say which model |

Some commits name no model, such as most that merge a story and most that start with `Specify`.

**Questionnaire:** I solved the questionnaire myself, without AI tools.

## Specification summary

Summarize your specification for the technical exercise: scope, the main requirements, and the assumptions you made.

The full text is [`spec.md`](prueba/especificacion/spec.md). The design is [`hld.md`](prueba/especificacion/hld.md), and the API contract is [`openapi.yaml`](prueba/especificacion/openapi.yaml).

**Scope:** quote, review, issue, endorse, cancel, history and search, with one agent role. The money of a change is shown before it is confirmed. Out of scope: payments, invoices, documents, email, customer access, renewal.

**Main requirements:**

- R01 to R05: quote with its premium, issue once, endorse and cancel with a pro rata amount, and the history of versions and movements.
- R06: search by business name or policy number, and filter by status.
- R07: a second agent reviews a quote above a threshold: any type above 1,000,000, a Restaurant or Workshop above 500,000.
- NFR1 and NFR2: each movement keeps its author, time and reason. The database rejects a change or removal of it, also from the application; the owner of the database could remove that protection. All errors of the API have one format.

**Assumptions** that change amounts or what an agent can do. `spec.md` has all of them:

- Amounts are rounded `HALF_UP` to two decimals. A pro rata amount uses the rounded annual premiums and real days, with the effective date included (A1 to A4).
- A quote whose start date passed cannot be issued (A7). A review is final and does not extend the quote (A24, A25).
- A cancellation before a scheduled endorsement first reverses it (A9). A cancellation is final (A10).
- A changed rate applies to new quotes and to later endorsements (A22).
- Quotes and changes from before the login keep the configured agent, `Agent A`. Any agent who logs in can review such a quote (A28).

### The pages

The data in the pictures is invented.

![A quote of a restaurant for 600,000 euros, approved by Bruno Field, with the button to issue the policy](extras/docs/screenshots/quote.png)

![A policy with its premium in force, a scheduled version, its premium movements and the forms to endorse and cancel](extras/docs/screenshots/policy.png)

## Decisions taken

The significant decisions you made, and why.

These are the decisions that the repository records. Each [ADR](prueba/especificacion/adr/) has its context and consequences. [`decisions.md`](prueba/especificacion/decisions.md) has the business rules.

| Decision | Why |
|---|---|
| One application with modules `quoting`, `policy` and `rating` (ADR-001), one Maven project for each layer (ADR-010) | One team and one database. The compiler checks the direction of the layers, and ArchUnit the limits between modules |
| PostgreSQL (ADR-002) | It enforces one policy per quote, and a trigger blocks changes to past movements |
| Direct calls in one transaction (ADR-004) | A policy is stored and its quote marked as issued together, or neither |
| Docker Compose as the way to run (ADR-005) | A reviewer needs one command and no cluster |
| `If-Match` to endorse and cancel, `Idempotency-Key` to issue, endorse and cancel | Two agents cannot overwrite each other's change of a policy, and a retry of one of these three adds nothing. Creating a quote has no such key |
| Every business rule and amount in the Java domain | The page only shows what the API decides. The search by status repeats the rule of the status in its query, and a test checks that both agree |
| The backend uses a database user with few permissions | It cannot change a premium movement, or delete anything. See [Observations](#observations) |
| OAuth 2.0 with Keycloak (ADR-003), after R01 to R07 | The history needs a reliable author, and the client put login out of scope |

- Architecture: separate modules, so that the compiler enforces the boundaries and not only a folder name.
- Design patterns: a factory for new policies, mappers between the domain and the database, and a strategy for the login provider.
- Composition over inheritance, so that classes stay small and can be tested alone.
- Records for values, classes for what has an identity, because a value should not change after it was created.
- The development harness, in which AI agents build each story from a specification, with tests first and an independent review.
- Everything in extras/: Kubernetes, Argo CD and Azure. The exercise did not ask for it. I added it to show how the application would be delivered.

## Options discarded

What you considered and rejected, and the reason.

| Rejected | Reason |
|---|---|
| Microservices | One team and one database. An issue would need a distributed transaction |
| Cosmos DB | Transactions and unique keys stay in one partition, and nothing protects past movements |
| H2 or SQLite | Other locking and search, so tests would not prove the real database |
| Events between modules, or event sourcing | Nothing consumes the events. Versions and movements already give the history |
| Kubernetes as the only way to run | A reviewer may not have a cluster |
| Processes on the host | They need exact versions of Java, Node and PostgreSQL |
| An agent name in a request header | Anyone can write it, and it would look like proof |
| Own login | Storing passwords is a risk with no benefit here |
| Login before the requirements | It would delay what the client asked for |
| Kafka, Redis, a full API gateway | No requirement needs them |

## Corrections made to AI output

Concrete cases where AI-generated output was wrong, incomplete, or contradicted your specification, what you did about it, and how you detected it.

[`ai-log.md`](prueba/especificacion/ai-log.md) has every recorded case. These are some of them.

| What was wrong | How it was detected | What was done |
|---|---|---|
| The specification and the design rounded a pro rata amount in different ways: 847.69 or 847.68 | An independent AI review recalculated the amounts | A1 and A3 say when to round. The case is a criterion (R03_AC2) |
| Cancelling before a scheduled endorsement was forbidden, but R04 accepts that date | The person questioned the assumptions | The cancellation reverses later endorsements |
| The backend connected to PostgreSQL as administrator, so it could remove the protection of the history | The person asked how personal data is protected | S16: a user with few permissions, and a separate step for migrations |
| `Idempotency-Key` accepted values that are not UUIDs, against R02_AC4 | An AI reviewer, with requests to the running application | One shared reader accepts only UUIDs, with tests |
| A business rule was designed in the browser, so the page could show a wrong premium | An AI reviewer, with the architecture rule ARC-10 | The domain decides the state of each version |
| A slow creation or review of a quote gave `500` and not `503` | An AI reviewer, with a slow database | Every save writes at once, and the criterion names all five saves |
| Tests passed with tables cut and a button hidden | An AI reviewer, with the running application | New tests that failed on that version |
| The pages looked unfinished, and later did not look like the mockups | The person, on the running application | S18 and S22 |
| The lists had no index for their order, and read the whole table | A load test that the person asked for | S24 adds two indexes |
| The folder structure was unclear: layers were only folders, a folder `domain` was inside the project `domain`, and tests were in several places | The person, reading the code | S21, S37, S63 and S64: one project for each layer, all tests in `prueba/tests/`, and additions in `extras/` |
| The version of the API was not set in one place | The person, reading the controllers | S36: one place sets it for all endpoints |
| The same checks of texts and dates existed twice, for quotes and for policies | An AI analysis that the person asked for | S55: one shared package |
| One page of Angular had almost 500 lines | An AI review that the person asked for. The person decided to divide it | S42: the page is divided by what each part does |
| Unit tests did not check visible behaviour: 39 of 749 passed without their logic, and 23 checked the structure of the code or no logic of the product | The person asked for a review of exactly this. The reviewer broke the code more than 250 times to see which tests notice | S43 and S45: the tests check behaviour, and a new test counts only if it was seen to fail without its code |
| Tests repeated the same rule with other values | The person asked for a check of duplicated tests | S43: one test for each rule, with a named case for each value |
| The complete check took too long for a small application | The person, waiting for it | While a story is built, only its own tests run, and the complete check runs once at the end. On GitHub it still takes about 80 minutes. The next step would be to divide the browser tests into jobs that run at the same time |

Some entries of the log say that the person had not reviewed a decision of the AI yet.

I found most of the problems of structure and appearance myself, by reading the code and using the application. For the others I relied on independent AI reviews and on the tests.

## How to run the tests

How to run the backend tests, the frontend tests, and any integration tests.

How to run the backend and the frontend **together**, step by step, from a clean checkout.

Run every command from the root folder of the repository. The commands were tried on macOS. `./run.sh` and `./verify.sh` were also tried on Ubuntu 24.04, with the packages that [`verify.yaml`](.github/workflows/verify.yaml) installs. Windows was not tried.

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

Each change of a quote or a policy leaves a line in the log of the API. How to see it, `./logs.sh` and three examples: [the logs](prueba/src/backend/README.md#logs).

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

## Observations

Known limits of your solution, what you would do with more time, and anything else the reader should know.

### Known limits

- An endorsement can raise a policy above the review thresholds without a review, because R07 covers only quotes.
- A scheduled endorsement cannot be undone. Until its date, no change with an earlier date is possible, except a cancellation, which reverses it.
- After a logout, an access token that somebody copied works up to 6 minutes more: it lasts 5 minutes, and the API allows 1 minute because clocks can differ.
- All users behind one internet address share the limit of 50 requests per second, with short bursts allowed.
- Search ignores case but not accents.
- The backend connects to PostgreSQL as `northgate_app`. It owns no table, deletes nothing and cannot change a premium movement. The owner of the database still could.
- `./verify.sh` has passed on the development machine and, on 2026-12-26, in a container with Ubuntu 24.04. The workflow [`verify.yaml`](.github/workflows/verify.yaml) is there to run it on GitHub for each push to a branch and each pull request. On 2026-12-27 its jobs `verify`, `verify-arm64` and `publish` were green there for `main` at `9d6f451`. Sonar analysed pull requests, such as the ones of S16 and S23. Its result there only informs.
- [`hld.md`](prueba/especificacion/hld.md#accepted-limits-and-risks) lists the other accepted limits.

### What is not in this delivery

This was cut. [What stays out](prueba/especificacion/spec.md#what-stays-out) says what each one would need.

- An agent cannot undo a scheduled endorsement.
- A large endorsement needs no second agent. Only quotes are reviewed.
- A quote has no number, and you cannot search the quotes. The search of policies finds your text only as you type it, not the same words in another order.
- While five saves wait for a lock, the preview of a change can wait 2 seconds and get `503`. Nothing is lost.
- `Log out` has three gaps. It fails in one tab if you open the application in another tab while the login server asks if you want to log out. A reload or a closed tab just after `Log out` can leave the session open, for up to 30 minutes without use. After `Your session has ended`, the application can open again without a password.
- No check looks for vulnerable versions of the libraries, and there are no metrics.
- The complete application on AKS is not built, neither as one environment nor as two.

### What is done

A story is done when the history of `main` has a commit that starts with its ID, such as `S14: `. The rest is in the [Priorities](prueba/especificacion/spec.md#priorities) of `spec.md`, and each story in [`stories/`](prueba/especificacion/stories/).
