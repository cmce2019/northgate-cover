# Decisions

Input for the specification and the HLD. `ENUNCIADO.md` wins over this file. Items marked *(assumption)*
are not in the requirements and must be listed as assumptions in `spec.md`.

## Principle

We do not know if this product will grow, so we optimize for change, not for scale. Decisions that are
expensive to reverse are made carefully now. The rest get a clean boundary and a written trigger, not an
implementation. Every component names the requirement or risk it covers, or it is removed.

## Priorities

| Priority | Items |
|---|---|
| Must | R01-R07, NFR1, NFR2, exact premiums, README, gradual commits, one command to start |
| Should | OAuth 2.0, architecture and concurrency tests, CI running `verify.sh`, demo data, images published by CI, a production-like environment on local Kubernetes, deployment with Argo CD |
| Could | Backend on Azure Container Apps, then a temporary AKS environment, both created with Terraform, k6 load test, metrics, dependency and image scanning |
| Won't | Kafka, Redis, microservices, Cosmos DB, event sourcing, full API gateway |

Finish each level before starting the next.

## Business rules *(assumptions)*

| Topic | Decision |
|---|---|
| Rounding | Exact decimals, `HALF_UP`, rounded once at the end to two decimals |
| Term length | Real days, 365 or 366, both ends included |
| Days remaining | From the effective date to the end of the term, effective date included |
| Additional or return premium | (new annual - annual in force) x days remaining / days in term |
| Refund | Annual premium in force on the effective date x days remaining / days in term |
| Quote validity | The creation date plus 30 days is the last valid day |
| Start date already passed when issuing | Reject and ask for a new quote. Avoids backdated cover |
| Issued but not started | Active, with its start date visible. Changes cannot take effect before the start |
| Order of endorsements | An endorsement cannot be dated before the latest one. Same day is allowed |
| Cancellation before a scheduled endorsement | Allowed, because R04 accepts any date from today to the end of the term. The system reverses every endorsement dated after the cancellation, then refunds the premium in force |
| Undoing a scheduled endorsement | Allowed until the day before it takes effect, newest first. The system adds the opposite movement. Without it, one endorsement scheduled for month 11 blocks every earlier one. Not in this delivery (S12) |
| Limits on waiting | Every wait of a save has a maximum, and saves cannot use all the database connections. The number of agents on one policy is not limited: only one save can win anyway |
| Endorsement with the same insured value | Reject |
| Future-dated cancellation | Status is cancelled at once and further changes are blocked. The effective date is shown |
| Expired | Calculated from the date, never stored. A cancelled policy stays cancelled |
| Premium in force | The version valid today. A future version is shown separately |
| "Today" | One configured business time zone, `Europe/Madrid`. Timestamps are stored in UTC |
| Reason ("why") | Required for endorsement, cancellation and review. Issue records the quote it came from |
| Insured value | Accepts two decimals |

## R07: review of quotes *(assumption)*

A quote needs review if either condition is true:
- insured value above 1,000,000
- Restaurant or Workshop with insured value above 500,000

The thresholds are configuration, validated at startup. The agent sees every reason. The reviewer approves
or rejects with a comment, and must be different from the creator. A rejected quote cannot be issued. Review
does not extend the validity of the quote.

**Known risk, for the README:** a policy can be endorsed above the thresholds without review, because the
requirements only cover quotes.

## Reference amounts

| Case | Result |
|---|---:|
| Office, 10,000 (minimum applies) | 150.00 |
| Retail, 500,000 (no loading) | 1,050.00 |
| Retail, 500,000.01 (loading) | 1,155.00 |
| Workshop, 2,000,000 | 9,900.00 |
| Retail, 300,000 to 600,000, 182 of 365 days left | +376.96 |
| Then cancel with 100 of 365 days left | -379.73 |
| Term starting 2027-03-01 | 366 days |

## Architecture

- Java 25, the current long-term support release, for compiling and running.
- Modular monolith. Hexagonal modules with DDD: `quoting`, `policy`, `rating`.
- Aggregates: `Quote`, and `Policy`, which owns its versions and premium movements.
- Modules use each other only through their public package, `contract` (`api` until S37), and never read another module's tables.
- Each policy version stores the rate and rules used to price it.
- API versioned as `/api/v1`, stateless, two instances behind Nginx.
- A policy is read without a lock by one SQL statement, never by several (E25).
- Optimistic locking with `If-Match`. `Idempotency-Key` on issue, endorse and cancel.
- HTTP caching only for reference data. Never cache premiums, status or search.
- Health checks, structured logs, correlation ID in every response.
- `Log out` ends the session in the login server or says that it did not. After it the page never opens the application by itself: only the login server knows if this browser has a session, so it gives the last answer (E19).
- Composition over inheritance. Inheritance only for exceptions and framework types.

## Data

- PostgreSQL. Domain first, then JPA entities, then reviewed Flyway migrations. Hibernate only validates.
- UUID version 7 created by the application, typed IDs. Separate readable policy number.
- Repository interfaces in the domain. Persistence only through repositories, with an explicit `save`.
- Collections exposed by repositories, aggregates and records are immutable.
- Premium movements are insert-only, protected by a trigger.
- Migrations are backward compatible with the previous version.

## ADRs to write

| ADR | Decision | Rejected | Reconsider when |
|---|---|---|---|
| 001 | Modular monolith with hexagonal modules | Microservices: one team, one database | Teams need to deploy separately |
| 002 | PostgreSQL | Cosmos DB: transactions and unique keys limited to a partition, no database protection for past movements | Writes in several regions |
| 003 | OAuth 2.0 and OpenID Connect, PKCE, Keycloak locally, single role `agent` | Own login, unverified header, Entra ID locally | Tokens must not reach the browser: backend-for-frontend |
| 004 | Direct calls in one transaction | Event-driven: nothing consumes the events | Another system needs policy changes: transactional outbox |
| 005 | Docker Compose as the main way to run, Kubernetes for the local production-like environment | Kubernetes only: a reviewer may not have a cluster | Production deployment |
| 006 | Passwords are created at random inside each cluster, and never in Git | Sealed Secrets, SOPS: a key to keep for passwords that nobody needs to know. External Secrets: needs a store outside the cluster | Several people share a cluster, or it must be created again with its data |
| 007 | GitHub Actions tests and publishes, Argo CD deploys from Git. All checks run in `main` and in `release`: development runs the images published from `main`, production the ones published from `release` | A deploy command: nothing corrects a manual change. A GitHub runner on the Mac: a public repository could run foreign code on it | A cluster that GitHub can reach, or several versions at once |
| 009 | Backend on Azure Container Apps, with the page on the local machine | App Service: also valid, less close to Kubernetes. AKS first: a whole cluster for one container | The page must be public |
| 008 | AKS created with Terraform, temporary and without public access | Bicep: only for Azure. Clicking in the portal: cannot be repeated or reviewed | It must stay on, or real users need it |

ADR-003 is a deliberate addition: authentication is out of scope, but NFR1 needs a reliable author. Build it
after R01-R07 and declare it in the README.
