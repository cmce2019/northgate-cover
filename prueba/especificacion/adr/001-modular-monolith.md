# ADR-001: Modular monolith with hexagonal modules

**Status:** accepted. [ADR-010](010-one-project-per-layer.md) puts each layer in its own Maven project

## Context

One team and one database. The rules change more often than the technology, and we do not know if the product will grow.

## Decision

One deployable with modules `quoting`, `policy` and `rating`. Each has `domain`, `application`, `infrastructure` and a public `api` (from S37 `contract`). `com.northgate.app` connects them and belongs to no module: it may use their `application` ports, never their `domain` or `infrastructure`, and nothing depends on it.

## Rejected

| Option | Why |
|---|---|
| Microservices | One team and one database. Issuing a policy would need a distributed transaction |
| Layers without modules | Nothing stops one area from using the tables of another |

## Consequences

- Issuing a policy is one local transaction
- ArchUnit must check the limits (ARC-1 to ARC-4), because the compiler does not
- `quoting` and `policy` each declare small ports such as `CurrentAgent`. This repeats a few lines and keeps `shared` small
- One exception from S55: the checks of typed texts and dates are in `com.northgate.shared.validation`, in the project `presentation`. They name no concept of a module, and a correction in only one copy would let the same text pass in one module and not in the other

## Reconsider when

Teams need to deploy separately.
