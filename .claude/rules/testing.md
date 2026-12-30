---
paths:
  - "prueba/tests/**"
---
# Testing

**Test first, only for business logic and visible behaviour:** a rule, an answer of the API, or what an agent does and sees.
**At most 10 tests for a story, over all levels.** A table of values is one test.

No test for tags, CSS, file places, annotations, configuration, scripts, infrastructure or texts.

| Change | Check before the commit |
|---|---|
| Text, picture | None: read it |
| Script, pipeline, infrastructure | Run it once, or its `validate` |
| Java | `./verify.sh backend` |
| Page | `./verify.sh frontend` and the browser file of that page |
| Before a release | `./verify.sh`, at most 20 minutes |

## Levels and tools

- Domain, JUnit 5: every rule and boundary, no Spring, no mocks. PIT mutation score at least 85%.
- Application, JUnit 5: use cases with in-memory ports.
- Integration, Testcontainers with PostgreSQL: repositories, migrations, trigger, locking.
- API, Spring Boot test: contract, errors, `If-Match`, idempotency.
- Architecture, ArchUnit: ARC rules.
- Acceptance, Playwright: one path per requirement.

## A good test

- Name requirement and behaviour: `R03_AC2_returns_premium_when_value_goes_down`.
- See it fail for the missing behaviour. Existing code: break the line, see it fail, restore it.
- Assert exact amounts and dates calculated by hand, never a tolerance.
- Always test 10,000, 500,000, 500,000.01 and 2,000,000, the first and last day of a term, leap years.
- Concurrency: two real transactions. Issuing one quote twice creates one policy.
- Mock only external systems.
- Wait for a state, never a time. After a restart, for both API instances. Never repeat a test until it passes.

## Scripts

- `HARNESS_STORY=<ID> .claude/scripts/first-failure.mjs`, before the code: each test with `<ID>_` in its name that `main` does not have must fail, or be declared with number and reason in `prueba/especificacion/stories/<ID>.md`. It prints the missing rows. **Exit 1: proven. Exit 0: refused.** Not while `./verify.sh` runs.
- `.claude/hooks/unit_tests.py`, after an edit and when a developer agent finishes: refuses new lines of unit tests that read annotations, class internals, project files or private members.
