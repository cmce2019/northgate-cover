# ADR-004: Direct calls in one transaction

**Status:** accepted

## Context

Issuing changes a quote and a policy, and both or none must be stored.

## Decision

`policy` calls the `api` of `quoting` inside its transaction. This is the only use case that changes two aggregates.

## Rejected

| Option | Why |
|---|---|
| Events between modules | Nothing consumes them, and the agent would see a policy before its quote is closed |
| Event sourcing | The history needed is versions and movements, which tables already give |

## Consequences

- Easy to follow and to test
- `policy` depends on `quoting` when issuing

## Reconsider when

Another system needs policy changes: add a transactional outbox.
