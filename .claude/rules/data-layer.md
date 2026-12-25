---
paths:
  - "prueba/src/backend/**/persistence/**"
  - "prueba/src/backend/**/db/migration/**"
---
# Data layer: code-first with migrations

Order: domain model -> JPA entity -> Flyway migration. Never design the domain from the tables.

1. Change the domain first, then the entity and its mapper.
2. Draft the SQL. For the first migration, export the schema from the entities with
   `jakarta.persistence.schema-generation.scripts.action=create`. For later changes, write only the
   difference.
3. Review the draft: explicit constraint names, `NOT NULL`, `numeric(12,2)` for money, foreign keys.
4. Add what entities do not express: the trigger that blocks changes to premium movements, the trigram
   index for name search, check constraints.
5. Save it as `V<yyyyMMddHHmm>__<module>_<description>.sql`, directly in `db/migration/`, in the same commit as the
   entity.
6. Run the integration tests against PostgreSQL.
7. Every order of a list has an index with the same columns, also the ID at the end. See the skill `fast-queries`.

## Identifiers

- Every table has a `uuid` primary key. Use UUID version 7: it is ordered by time, so indexes stay compact.
- The application creates the ID through an `IdGenerator` port, before saving. No `@GeneratedValue`.
- `@Version` is a wrapper type (`Long`), so Spring Data sees a new entity as new and does not run a
  `SELECT` before the `INSERT`.
- Never store a UUID as text.
- The policy number is separate from the ID: readable, unique, created from a database sequence, for
  example `NC-000123`. Gaps are allowed.

## Safety

- `spring.jpa.hibernate.ddl-auto=validate` in every environment. Never `update` or `create`.
- Never edit a merged migration. Add a new one.
- `validate` checks tables, columns and types, not constraints, indexes or triggers. Those need their own
  integration test.
- Entities have a `@Version` column for optimistic locking.
- Demo data goes in a separate location, loaded only by the local profile.
