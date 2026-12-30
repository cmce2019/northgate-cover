# ADR-002: PostgreSQL

**Accepted.** Flyway creates the schema, and Hibernate only validates it.

**Why:** a unique key gives one policy per quote (R02), and a trigger protects past movements (NFR1), even from an application bug.

| Rejected | Why |
|---|---|
| Cosmos DB | Unique keys only inside a partition, and nothing protects past movements |
| H2 or SQLite | Other locking and no trigram search, so tests prove less |

**Cost:** tests need Docker. The table owner can disable the trigger, so the application is not the owner.

**Reconsider when** writes are needed in several regions.
