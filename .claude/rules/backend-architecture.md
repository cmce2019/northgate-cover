---
paths:
  - "prueba/src/backend/**"
---
# Backend architecture

One Maven project for each layer in `prueba/src/backend/` ([ADR-010](../../prueba/especificacion/adr/010-one-project-per-layer.md)). The compiler checks the direction:

```mermaid
flowchart LR
  bootstrap --> presentation --> infrastructure --> application --> domain
  bootstrap --> persistence --> application
  bootstrap --> migrations
```

| Project | What goes there |
|---|---|
| `domain` | Aggregates, value objects, domain services, repository interfaces, what a module offers to the others (`api`), and `shared`. Only Java |
| `application` | Use cases, commands, results and the ports they need |
| `infrastructure` | Settings, clock, ids and the current agent, for several projects |
| `persistence` | JPA and SQL: entities and the classes that implement the repositories |
| `migrations` | The SQL files of Flyway and what runs them |
| `presentation` | Controllers, payloads, filters and the error format |
| `bootstrap` | The start of the application. It joins the others |

Inside a project the packages are `com.northgate.<module>` (`quoting`, `policy`, `rating`), then the layer, then what a class is, such as `model` or `controller`.
`com.northgate.app` has what belongs to no module, and `com.northgate.shared` only `Money` and error types.
S37 removes the layer from the packages, renames `api` to `contract` and moves the tests. Until then the names in the rules are the ones of today.

| ID | Rule | Checked by |
|---|---|---|
| ARC-1 | Dependencies point inward: packages `infrastructure` -> `application` -> `domain`, in every project | ArchUnit |
| ARC-2 | `domain` does not depend on Spring, JPA, Jackson or Bean Validation | ArchUnit |
| ARC-3 | A module uses another module only through its `api` package. No cycles | ArchUnit |
| ARC-4 | Controllers call use cases only, never repositories | ArchUnit |
| ARC-5 | `@Transactional` appears only in `application` | ArchUnit |
| ARC-6 | Nothing calls `now()` without a `Clock` | ArchUnit |
| ARC-7 | No `double` or `float` in `domain`, `application` or `api` | ArchUnit |
| ARC-8 | Constructor injection only | ArchUnit |
| ARC-9 | Premium movements cannot be updated or deleted | Database trigger and integration test |
| ARC-10 | Business rules live in `domain`, not in services, controllers or SQL | Independent review |
| ARC-11 | JPA, Spring Data, JDBC and SQL are used only in `infrastructure/persistence` | ArchUnit |
| ARC-12 | The schema is created only by migrations and matches the entities | `ddl-auto=validate` in integration tests |
| ARC-13 | Data is written only through a repository's `save`, called from `application` | ArchUnit |
| ARC-14 | Collections returned by repositories, aggregates and records are immutable | Unit and integration tests |
| ARC-15 | Every endpoint except health requires a valid token with the `agent` role | Test over all endpoints |

`rating` has no web or persistence code. Do not create empty layers to look symmetrical.
