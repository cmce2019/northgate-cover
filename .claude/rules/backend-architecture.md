---
paths:
  - "prueba/src/backend/**"
---
# Backend architecture

```
com.northgate.<module>/          # quoting, policy, rating
  api/              # what other modules may use: interfaces and records
  domain/           # aggregates, value objects, domain services, repository interfaces
  application/      # use cases, commands, query ports
  infrastructure/   # web, persistence, configuration
com.northgate.shared/            # Money and error types only
```

| ID | Rule | Checked by |
|---|---|---|
| ARC-1 | Dependencies point inward: `infrastructure` -> `application` -> `domain` | ArchUnit |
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
