# ADR-002: PostgreSQL

**Status:** accepted

## Context

A quote becomes at most one policy (R02), and past movements cannot change (NFR1). The data is relational.

## Decision

PostgreSQL, with a unique key on the quote of a policy and a trigger that blocks changes to movements. Flyway creates the schema and Hibernate only validates it.

## Rejected

| Option | Why |
|---|---|
| Cosmos DB | Transactions and unique keys are limited to a partition, and nothing in the database protects past movements |
| H2 or SQLite | Different locking and no trigram search, so tests would not prove production |

## Consequences

- The two guarantees hold even with a bug in the application
- Tests need Docker
- The owner of the table can still disable the trigger. In production the application must not own its tables

## Reconsider when

Writes are needed in several regions.
