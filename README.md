# Technical Assessment — Submission

**TL;DR**

- Northgate Cover: agents quote, issue, endorse and cancel small business policies. Java and Spring Boot, Angular, PostgreSQL.
- Start it with `./run.sh`, which needs only Docker. Check it with `./verify.sh`. See [How to run the tests](#how-to-run-the-tests).
- Not finished: agents log in, but the API does not check the login yet, so nobody proves the author of a change. See [Observations](#observations).

This repository is your submission. Fill in this README, the questionnaire answers, and the technical exercise, then send us the repository URL.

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

**Questionnaire:** its rules forbid AI. The history has no evidence either way. *To complete by the person who delivers:* confirm it, and name any AI tool that was used outside this repository.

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
- Until E04 the API does not use the login: the author of a change is a name configured in the API (A19).

### The pages

The data in the pictures is invented.

![A quote of a restaurant for 600,000 euros, approved by Agent B, with the button to issue the policy](docs/screenshots/quote.png)

![A policy with its premium in force, a scheduled version, its premium movements and the forms to endorse and cancel](docs/screenshots/policy.png)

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
| OAuth 2.0 with Keycloak (ADR-003), after R01 to R07. Agents log in, but the API does not check it until E04 | The history needs a reliable author, and the client put login out of scope |

*To complete by the person who delivers:* which of these decisions you took yourself. The history does not say it for each one.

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

Some entries of the log say that the person had not reviewed a decision of the AI yet.
*To complete by the person who delivers:* any case that the log does not have, and which of these decisions you have reviewed.

## How to run the tests

How to run the backend tests, the frontend tests, and any integration tests.

How to run the backend and the frontend **together**, step by step, from a clean checkout.

Run every command from the root folder of the repository. The commands were tried on macOS. Linux and Windows were not tried.

### Required programs

| To | Needs |
|---|---|
| Run (`./run.sh`) | Only Docker: Engine 25 or later, and the Compose plugin. Tried with Engine 29.5.2 and Compose 5.8.1 |
| Verify (`./verify.sh`) and correct the format | Also JDK 25 and Node 24 (24.15 or later), as in the images. Maven is not needed: `mvnw` downloads it. The browser tests download Chromium |

### Start the backend and the frontend together

1. Make sure that Docker runs.
2. Build and start everything: database, two API instances, Keycloak and Nginx. The first time takes longer.

   ```sh
   ./run.sh
   ./run.sh agents
   ```

3. Open `http://localhost:8080` and log in as `agent-a`, with the password that `./run.sh agents` printed. The header says `Working as Alba Marsh`.

No configuration is needed. `run.sh` creates the passwords of the database and of the two demo agents in `.local/`, which Git ignores.

### Review a quote as another agent

An agent cannot review a quote that they created. Until E04 the API does not use the login but a configured agent, so you change that agent with a restart. The data and your login are kept.

1. Start with `./run.sh`. Create a quote for a Restaurant with an insured value of `600000.00`. It waits for review.
2. Write a comment and select `Approve`. The page says `Another agent must review a quote that you created.`
3. Start again as another agent. The header still has the name of your login.

   ```sh
   NORTHGATE_AGENT_ID=agent-b NORTHGATE_AGENT_NAME="Agent B" ./run.sh
   ```

4. Open the quote again (menu `Quotes`), write a comment and select `Approve`. The quote is `Ready`, reviewed by `Agent B`, and you can issue the policy.
5. Go back to the first agent, with the same data:

   ```sh
   ./run.sh
   ```

### Search and logs

The page `Policies` searches by part of a business name or policy number, and filters by status.

Each transaction that tries to change a quote or a policy leaves a line in the log of the API, with `"event":"transaction"`, the operation, the outcome and the IDs. The outcome is `COMMITTED` for a saved change, `ROLLED_BACK` for one that ended before its commit, and `UNKNOWN` when the commit failed, so that it may or may not be stored. A request that is rejected before its transaction starts has no such line.

To see the lines, keep the application running, as either agent, and save a change in it, such as a new quote. Then run this. It does not start or restart anything. Without a running application, or without a line, it says so:

```sh
docker ps --quiet --filter "label=com.docker.compose.project.working_dir=$(pwd -P)" --filter label=com.docker.compose.service=api |
  while read -r container; do docker logs "$container" 2>&1; done |
  grep '"event":"transaction"' || echo "No line to show: start the application and save a change, then run this again"
```

A restart that replaces the containers, such as a change of agent, starts new logs.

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

One part at a time. These have no browser tests:

```sh
./verify.sh architecture
./verify.sh backend
./verify.sh frontend
```

| Folder | Tests |
|---|---|
| `prueba/src/backend/` | Unit and integration tests of the Java code, in `src/test/` of the projects that have them. The tests of the database are in `bootstrap` |
| `prueba/src/frontend/src/` | Unit tests of the Angular code (`*.spec.ts`) |
| `prueba/tests/` | Acceptance tests of the backend (`backend/com/`), checks of the architecture rules (`backend/architecture/`), tests with Playwright of the pages, the scripts and this README (`e2e/`), and patches that each break an architecture rule, to prove that its check fails (`evals/`). `./verify.sh` does not apply the patches |

### Git hooks

Activate them once in your clone. They work in every worktree:

```sh
git config core.hooksPath .githooks
```

- A commit checks the format of the staged Java and Angular files in `prueba/src/`, and the lint rules of the Angular ones.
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
- The author of a change is not verified until E04: it is the name configured in the API. In a normal run nobody can approve a quote that needs review without the restart above.
- All users behind one internet address share the limit of 50 requests per second, with short bursts allowed.
- Search ignores case but not accents.
- The backend connects to PostgreSQL as `northgate_app`. It owns no table, deletes nothing and cannot change a premium movement. The owner of the database still could.
- On the pages of quotes, an error can be above the window on a phone, or with the text at 200%, in all three browsers. Story S29 corrects it.
- There is no CI, so `./verify.sh` has run only on the development machine. Sonar analysed pull requests, such as the ones of S16 and S23. Its result there only informs.
- [`hld.md`](prueba/especificacion/hld.md#accepted-limits-and-risks) lists the other accepted limits.

### Not in v1.0

`v1.0` is level 1 of [`spec.md`](prueba/especificacion/spec.md#priorities): the application that runs with Compose. These stories of levels 2 and 3 are not part of it. With more time, they are the next work, level 2 first.

A story is done when the history of `main` has a commit that starts with its ID, such as `S14: `.

| Level | Story | Outcome |
|---|---|---|
| 2 | S12 | Undo a scheduled endorsement |
| 2 | S11 | The page helps two agents who work on the same policy. The data is already safe |
| 2 | S17 | Names and reasons that can be read: no invisible or broken characters |
| 2 | S19 | Sort the lists |
| 2 | E18 | The login server runs with the application |
| 2 | E19 | Agents log in to use the application |
| 2 | E04 | The API accepts only verified agents |
| 2 | E05 | Every change is verified in CI |
| 2 | E14 | SonarQube Cloud sees the code and its tests |
| 2 | S09 | Demo data |
| 2 | E08 | CI publishes the images that it tested |
| 2 | E06 | Run on Kubernetes |
| 2 | E09 | Argo CD deploys what is approved in Git |
| 2 | S27 | No repeated code in the page and its tests |
| 2 | S29 | See every error on the pages of quotes |
| 2 | S31 | Know which quotes can still become a policy |
| 2 | S32 | Find a quote or a policy as a customer names it |
| 3 | E13 | The backend runs on Azure |
| 3 | E10 | Terraform creates the AKS environment |
| 3 | E11 | The application runs on AKS |
| 3 | E07 | See failures and vulnerable dependencies |
| 3 | S10 | Know how it behaves with many users |
| 3 | S30 | A second person approves a large change of a policy |

The stories are in [`stories/`](prueba/especificacion/stories/).
