# Technical Assessment — Submission

This repository is your submission. Fill in this README, the questionnaire answers, and the technical exercise, then send us the repository URL.

| Folder | Content |
|---|---|
| `cuestionario/` | The questionnaire |
| `prueba/` | The exercise. [How to run it](prueba/src/README.md) |

**Interested in how it scales?** See the branch [`extras`](https://github.com/cmce2019/northgate-cover/tree/extras/extras): the same code on Kubernetes and Azure, with measurements. It is an extra, not part of the assessment.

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

- **Claude Code** (Opus 5.6 and Sonnet 5.6) for specification, code, tests and review, with a [harness of agents](prueba/especificacion/harness.md) and the plugin Superpowers. SonarQube and web search, only to read.
- **Questionnaire:** I solved the questionnaire myself, without AI tools.

## Specification summary

Summarize your specification for the technical exercise: scope, the main requirements, and the assumptions you made.

- **Scope:** agents quote, review, issue, endorse and cancel policies, and search them with their history.
- **Requirements:** R01 to R07, NFR1 and NFR2, with criteria in [`spec.md`](prueba/especificacion/spec.md). Design: [`hld.md`](prueba/especificacion/hld.md).
- **Assumptions:** amounts are rounded `HALF_UP` to two decimals, pro rata uses real days, and a cancellation first reverses a scheduled endorsement.

## Decisions taken

The significant decisions you made, and why.

- **Architecture:** the compiler separates layers, tests separate modules.
- **Login:** a review needs a second, proven person.
- **PostgreSQL:** real transactions and locks, and it protects past movements itself.
- **Factory, mappers and strategy:** for new policies, the database and the login provider.
- **Composition over inheritance:** small classes that can be tested alone.
- **Records for values, classes for identity:** a value should not change.
- **A development harness:** tests first, and an independent review.

More: [decisions](prueba/especificacion/decisions.md).

## Options discarded

What you considered and rejected, and the reason.

- **Microservices, events:** one team and one database.
- **Cosmos DB:** nothing protects past movements.
- **H2 or SQLite for tests:** other locking and search than PostgreSQL.

## Corrections made to AI output

Concrete cases where AI-generated output was wrong, incomplete, or contradicted your specification, what you did about it, and how you detected it.

| Wrong | Detected by | Correction |
|---|---|---|
| No cancellation before a scheduled endorsement | My question about the assumptions | It reverses the endorsement |
| Unclear folders and API version | Reading the code | One project for each layer, one place for the version |
| Duplicated code, a page of almost 500 lines | Code review | Shared package, divided page |
| Tests without visible behaviour, or repeated | Reading the code | Each new test must fail first |
| Pages without a finished look | Using the application | New design |
| Slow complete check | Waiting for it | Only tests of visible behaviour, at most 10 for a story |

More cases: [`ai-log.md`](prueba/especificacion/ai-log.md). I reviewed them.

## How to run the tests

How to run the backend tests, the frontend tests, and any integration tests.

How to run the backend and the frontend **together**, step by step, from a clean checkout.

The application needs only Docker 25 or later. Open `http://localhost:8080` and log in as `agent-a`, with the password that the second command shows:

```sh
./run.sh
./run.sh agents
```

All tests, also with JDK 25 and Node 24. For one part, add `backend` (unit and integration) or `frontend`:

```sh
./verify.sh
```

More: [`prueba/src/README.md`](prueba/src/README.md).

## Observations

Known limits of your solution, what you would do with more time, and anything else the reader should know.

- An endorsement above the review thresholds needs no second agent, and a scheduled endorsement blocks earlier ones and cannot be undone. With more time I would start with these two.

All limits: [`prueba/src/README.md`](prueba/src/README.md#observations).
