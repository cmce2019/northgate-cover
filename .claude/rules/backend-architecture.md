---
paths:
  - "prueba/src/backend/**"
---
# Backend architecture

One Maven project per layer in `prueba/src/backend/` ([ADR-010](../../prueba/especificacion/adr/010-one-project-per-layer.md)). The compiler checks the direction:

```mermaid
flowchart LR
  bootstrap --> presentation --> infrastructure --> application --> domain
  bootstrap --> persistence --> application
  bootstrap --> migrations
```

- `domain`: aggregates, value objects, domain services, repository interfaces, `contract` (what a module offers), `shared`. Only Java
- `application`: use cases, commands, results, ports
- `infrastructure`: settings, clock, ids, current agent
- `persistence`: JPA entities, SQL, repository implementations
- `migrations`: Flyway SQL files and their runner
- `presentation`: controllers, payloads, filters, error format
- `bootstrap`: starts the application

Packages: `com.northgate.<module>` (`quoting`, `policy`, `rating`), then a kind, like `model`.
`com.northgate.app` belongs to no module. `com.northgate.shared` has only what every module needs, like `Money`. `shared.validation`, in `presentation`, checks payloads.

Checked by ArchUnit, or as in brackets.

| ID | Rule |
|---|---|
| ARC-1 | Dependencies point inward: `persistence`, `presentation`, `configuration` -> `application` -> `domain` |
| ARC-2 | `domain` does not depend on Spring, JPA, Jackson or Bean Validation |
| ARC-3 | A module uses another only through its `contract` package. No cycles |
| ARC-4 | Controllers call use cases, never repositories |
| ARC-5 | `@Transactional` only in `application` |
| ARC-6 | No `now()` without a `Clock` |
| ARC-7 | No `double` or `float` in `domain`, `application` or `contract` |
| ARC-8 | Constructor injection only |
| ARC-9 | Premium movements cannot be updated or deleted (database trigger and integration test) |
| ARC-10 | Business rules only in `domain`, not in services, controllers or SQL (independent review) |
| ARC-11 | JPA, Spring Data, JDBC and SQL only in `persistence` |
| ARC-12 | Only migrations create the schema. It matches the entities (`ddl-auto=validate` in integration tests) |
| ARC-13 | Data is written only through a repository's `save` from `application` |
| ARC-14 | Repositories, aggregates and records return immutable collections |
| ARC-15 | Every endpoint except health requires a valid token with the role `agent` (test over all endpoints) |

No empty layers: `rating` has no web or persistence.
