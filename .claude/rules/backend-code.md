---
paths:
  - "prueba/src/backend/**/*.java"
---
# Java code design

## Which type

- `record`: value objects, commands, payloads (`Money`, `Term`, `EndorsePolicyCommand`).
- Final class: aggregates (`Quote`, `Policy`).
- Class: JPA entities, only in `persistence` (`PolicyEntity`).
- `enum`: closed list (`BusinessType`). Sealed interface: closed list where each case has different data.
- Interface: ports (`PolicyRepository`) and real variation, never one per class.
- Records validate in the compact constructor. `Money` normalizes its scale.
- Prefer composition. No inheritance between domain classes.

## Domain

- Aggregates have no setters and reject invalid changes themselves: `endorse`, `cancel`, `Policy.issueFrom(...)`.
- One aggregate per transaction. Exception: issuing also converts the quote.
- IDs are typed: `PolicyId`, `QuoteId`.
- Pass `LocalDate today` to `domain`. Only `application` reads the `Clock`.
- Derive the policy status from dates and cancellation, never store "expired".
- Rates, limits and thresholds are data, not code.

## Repositories

- One per aggregate: `QuoteRepository`, `PolicyRepository`. None for versions or movements.
- The interface is in `domain`, without `Page`, `Specification`, entities or SQL. The implementation is in `persistence`, folder `jpa`, and maps entities. Spring Data interfaces are package-private.
- Search and history use a query port in `application` that returns records: `PolicySearchQuery`.
- Only use cases call repositories. Changes end with `save`, not dirty checking.
- `save` adds versions and movements. It never updates or deletes movements.

## Collections

- Return `List.copyOf(...)` or `stream.toList()`, never `null`.
- `Policy` exposes `versions()` and `movements()` as copies. Only `endorse` and `cancel` add one.
- JPA entities keep mutable collections, for Hibernate.

## Patterns

- Use: ports and adapters, repository, factory method, specification for the R07 review rule.
- Never: strategy for business types, state for status, generic base services, custom frameworks.

## Contracts

- Payloads are records in `presentation`.
- Amounts are strings with two decimals: `"1050.00"`.
- Bean Validation checks format, the domain checks business rules.
- Business errors extend `BusinessRuleViolation` with a stable code. One `@RestControllerAdvice` returns RFC 9457 problem details.
- Policy changes require `If-Match` with the version the agent saw. Outdated: `412`.

## Code

- Early return, one thing per method.
- Names from the client's glossary: policy, quote, endorsement, premium movement.
- `Optional` only as return type, instead of `null`.
- Never catch an exception only to log or ignore it.
- Comments explain why. No commented-out code. No Lombok.
- Open Session in View is off. Lists use projections, not aggregates.
