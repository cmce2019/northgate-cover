# Decisions

The choices behind the design. Business rules and their impact: [Assumptions](spec.md#assumptions). Reasons and rejected options: [ADRs](adr/). Details: [`hld.md`](hld.md).

**Principle:** we do not know if the product will grow, so we optimize for change, not for scale. Decisions that are expensive to reverse are made carefully now. The rest get a clean boundary and a written trigger. Every component covers a requirement or a risk, or it is removed.

| ADR | Decision | Reconsider when |
|---|---|---|
| [001](adr/001-modular-monolith.md) | Modular monolith, hexagonal modules | Teams deploy separately |
| [002](adr/002-postgresql.md) | PostgreSQL | Writes in several regions |
| [003](adr/003-oauth.md) | OAuth 2.0, OpenID Connect, PKCE, Keycloak. Out of scope for the client, added because NFR1 needs a reliable author | Tokens must not reach the browser |
| [004](adr/004-direct-calls.md) | Direct calls in one transaction | Another system needs policy changes |
| [005](adr/005-docker-compose.md) | Docker Compose to run | Production deployment |
| [010](adr/010-one-project-per-layer.md) | One Maven project per layer | Teams own different modules |

Kubernetes, Argo CD and Azure are an extra, in the [branch `extras`](https://github.com/cmce2019/northgate-cover/tree/extras/extras).

**Not used:** Kafka, Redis, microservices, Cosmos DB, event sourcing, full API gateway.

## Architecture

- Java 25, the current long-term support release.
- Aggregates: `Quote`, and `Policy` with its versions and movements.
- Modules use each other only through `contract`, and never read another module's tables.
- Each policy version stores the rate and rules that priced it.
- The API is stateless: two instances behind Nginx.
- One SQL statement reads a policy, without a lock.
- `If-Match` and `Idempotency-Key` protect changes.
- Only reference data is cached, never premiums, status or search.
- Every wait of a save has a limit, and saves cannot use all the database connections.
- After `Log out` the page never opens the application by itself: only the login server knows if a session exists.
- `PolicyFactory` makes new policies, mappers separate the domain from the database, and `LoginProvider` in the page is a strategy: Keycloak here, Entra ID for the same page on Azure (branch `extras`).
- Inheritance only for exceptions and framework types.

## Data

- Domain first, then JPA entities, then Flyway migrations. Hibernate only validates.
- UUID version 7 created by the application, typed IDs, and a separate readable policy number.
- Repository interfaces are in the domain, with an explicit `save`.
- Collections exposed by repositories, aggregates and records are immutable.
- Movements are insert-only, protected by a trigger.
- Migrations are backward compatible with the previous version.
