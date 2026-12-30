# ADR-001: Modular monolith

**Accepted.** One application with the modules `quoting`, `policy` and `rating`. The layers: [ADR-010](010-one-project-per-layer.md).

**Why:** one team and one database, and issuing a policy is one local transaction.

| Rejected | Why |
|---|---|
| Microservices | Issuing would need a distributed transaction |
| Layers without modules | Nothing stops one area from using the tables of another |

**Cost:** a module uses another only through its `contract`, and only ArchUnit checks that.

**Reconsider when** teams need to deploy separately.
