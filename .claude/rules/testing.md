---
paths:
  - "prueba/src/backend/*/src/test/**"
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

## Learned in this project

Each of these made a test fail with correct code.

- A test server listens on `127.0.0.1`, not on every address.
- A port is free only if nothing answers on it. A program of the Mac can have a port that Docker also gives.
- After a restart, wait for each of the two API instances. One `200` through Nginx speaks for one of them.
- Keep few connections open at once from the Mac to a container, for example 50. Colima forwards them with at most 1,024 open files, shared by every copy that runs.
- Wait for a state, never for a time, and never run a failed test again to make it pass.
