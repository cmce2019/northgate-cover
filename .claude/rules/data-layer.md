---
paths:
  - "prueba/src/backend/**/persistence/**"
  - "prueba/src/backend/**/db/migration/**"
---
# Data layer: code-first with migrations

Order: domain model -> JPA entity and mapper -> Flyway migration, in one commit. Steps: skill `new-migration`.

## Migration

- File: `db/migration/V<yyyyMMddHHmm>__<module>_<description>.sql`, only the difference.
- Named constraints, `NOT NULL`, `numeric(12,2)` for money, foreign keys.
- Never edit a merged migration: add one.
- By hand: trigger on premium movements, trigram index for the search, check constraints. They need their own integration test, because `validate` checks only tables, columns and types.
- Every order of a list has an index with the same columns, the ID last. See skill `fast-queries`.
- `spring.jpa.hibernate.ddl-auto=validate` everywhere. Never `update` or `create`.

## Identifiers

- Every table has a `uuid` primary key, UUID version 7, never text.
- The application creates it with the `IdGenerator` port before saving. No `@GeneratedValue`.
- `@Version` gives optimistic locking. It is a `Long`, so an insert needs no `SELECT` before.
- The policy number is separate, from a database sequence: `NC-000123`. Gaps are allowed.

Demo data comes only from `./run.sh demo`, never from a migration.
