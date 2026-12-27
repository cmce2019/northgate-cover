---
paths:
  - "prueba/src/frontend/**/*.spec.ts"
  - "prueba/tests/**"
---
# Testing

| Level | Covers | Tool |
|---|---|---|
| Domain | Every rule and boundary, no Spring and no mocks | JUnit 5, parameterized |
| Application | Use case flow, with in-memory ports | JUnit 5 |
| Integration | Repositories, migrations, trigger, locking | Testcontainers with PostgreSQL |
| API | Contract, errors, `If-Match`, idempotency | Spring test client |
| Architecture | ARC rules | ArchUnit |
| Acceptance | Each criterion through the UI | Playwright |

- Names state the behavior and the requirement: `R03_AC2_returns_premium_when_value_goes_down`.
- Write the failing test first. Assert exact amounts, never a tolerance.
- Always test 10,000, 500,000, 500,000.01 and 2,000,000, the first and last day of a term, and leap
  years.
- Concurrency tests run two real transactions: issuing one quote twice creates one policy.
- Each repository and aggregate that returns a collection has a test proving that modifying it throws
  `UnsupportedOperationException`.
- Mock only external systems. Never mock domain classes.
- Mutation testing with PIT on `domain`: at least 85%. Coverage alone proves nothing.

## Before the code

`work.py start` accepts a story only if EACH of its new tests fails. New is a test with the ID of the story in a name that `main` does not have. One that
passes, is skipped or does not run is refused, unless the story declares it in `prueba/especificacion/stories/<ID>.md`:

```
## Tests that do not fail before the code

| Tests | How many | Today | Why |
|---|---|---|---|
| `EntraIdTokenAcceptanceTest.` | 11 | passed | They protect what the backend already does with these tokens |
| `kubernetes/cluster.spec.ts › E21_AC2` | 4 | skipped | They need a cluster. The review removes `proxy_cookie_flags` and sees them fail |
```

- The first cell is any part of the line that the check prints: a file, a class or a whole name. `Today` is `passed`, `skipped` or `did not run`.
- A test that needs a cluster is always `skipped` here, so nobody saw it fail without the code. The reason says what shows that it can fail, or that nothing does.
- The number is exact: one test more or less is refused. A row covers only tests with that result, never one that fails.
- `HARNESS_STORY=<ID> .claude/scripts/first-failure.mjs` shows the result of every new test, and the rows that are missing. Not while `./verify.sh` runs.

## Unit tests

A unit test exists to fail when the logic is wrong. On 2026-12-26 a review broke the code more than 250 times: 39 of 749 tests could pass
without their logic, and one stayed green with the line that saves a quote deleted.

| Rule | How |
|---|---|
| **Behaviour only** | Assert results, errors, what is stored and what a person sees. Never annotations, names of classes, constants, getters, source files, private members or the class of a library. A hook refuses the usual ones |
| **Seen to fail** | Run each new test before its logic exists, and read that it fails for the missing behaviour, not for an import or a null. A test for code that exists already: break the line it protects, see it fail, restore the line |
| **The name is a promise** | For each thing that the name says (saves, once, locks, rejects), deleting the line that does it makes this test fail |
| **Exact values** | Amounts, days and dates calculated by hand, in the test. Two results of the code that are equal to each other prove nothing: both can be 0.00 |
| **A fake is not kinder than the real thing** | A repository in memory stores and returns copies, or counts the saves. A server answers later, not at once, when the test is about waiting or two requests |
| **Nothing happens, with its opposite** | "Accepts", "shows nothing" and "does nothing" also pass without any code. The same test first shows the case where something does happen |

## Learned in this project

Each of these made a test fail with correct code.

- A test server listens on `127.0.0.1`, not on every address.
- A port is free only if nothing answers on it. A program of the Mac can have a port that Docker also gives.
- After a restart, wait for each of the two API instances. One `200` through Nginx speaks for one of them.
- Keep few connections open at once from the Mac to a container, for example 50. Colima forwards them with at most 1,024 open files, shared by every copy that runs.
- Wait for a state, never for a time, and never run a failed test again to make it pass.
