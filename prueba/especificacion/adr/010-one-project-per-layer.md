# ADR-010: One Maven project for each layer

**Accepted.** Still one application.

**Why:** the compiler checks the direction of the layers: the domain cannot see Spring.

| Project | Content | Uses |
|---|---|---|
| `domain` | Rules, `contract`, `shared` | Only Java |
| `application` | Use cases | `domain` |
| `infrastructure` | Settings, clock, ids, current agent | `application` |
| `persistence` | JPA, SQL | `application` |
| `migrations` | Flyway | None |
| `presentation` | Controllers, errors | `infrastructure` |
| `bootstrap` | Start | All |

All Java tests are in `prueba/tests/pom.xml`.

| Rejected | Why |
|---|---|
| One per module and layer | More than ten projects for one team |
| Tests beside the code | Six places with tests |

**Cost:** a feature touches several projects. Only ArchUnit checks the modules (ARC-3).

**Reconsider when** teams own different modules.
