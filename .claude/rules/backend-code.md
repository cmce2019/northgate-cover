---
paths:
  - "prueba/src/backend/**/*.java"
---
# Java code design

## Class, record, enum or interface

| Use | For | Example |
|---|---|---|
| `record` | Values without identity: value objects, commands, API payloads, events | `Money`, `Term`, `EndorsePolicyCommand` |
| Final class | Aggregates: identity, lifecycle, protected invariants | `Quote`, `Policy` |
| Class | JPA entities, only in `infrastructure` | `PolicyEntity` |
| `enum` | Closed list without behavior per value | `BusinessType`, `MovementType` |
| Sealed interface | Closed list where each case carries different data | `ReviewDecision` |
| Interface | Ports, and real variation. Never one per class by habit | `PolicyRepository` |

- Records validate in the compact constructor and copy collections with `List.copyOf`.
- `Money` normalizes its scale, because `BigDecimal.equals` treats `1.0` and `1.00` as different.
- A JPA entity is never a record, and never leaves `infrastructure`.

## Domain model

- Aggregates have no setters. Methods say what happens: `endorse`, `cancel`.
- An aggregate rejects an invalid change itself. Callers do not check first.
- Create aggregates with named factories: `Policy.issueFrom(...)`.
- One use case changes one aggregate per transaction. Issuing also marks the quote as converted: this
  is the only exception, and it is documented in the HLD.
- IDs are typed: `record PolicyId(UUID value)`, `record QuoteId(UUID value)`. The compiler then rejects a
  quote ID where a policy ID is expected.
- Pass `LocalDate today` to the domain. Only `application` reads the `Clock`.
- Policy status is derived from dates and cancellation. Do not store "expired".

## Repositories

- One repository per aggregate: `QuoteRepository`, `PolicyRepository`. None for versions or movements,
  because they belong to `Policy`.
- The interface is in `domain` and speaks the domain language: `findByNumber(PolicyNumber)`, `save(Policy)`.
  It never exposes `Page`, `Specification`, entities or SQL.
- The implementation is in `infrastructure/persistence`. It wraps Spring Data and maps between entities
  and aggregates. Spring Data interfaces are package-private.
- Search and history are reads, not aggregates. They use a query port in `application` that returns
  records, for example `PolicySearchQuery`.
- Use cases call repositories. Aggregates, controllers and domain services never do.
- Every change ends with an explicit `save`. Never rely on Hibernate dirty checking, entity listeners or
  database access hidden in a mapper.
- `save` adds new versions and movements. It never updates or deletes existing movements.
- `@Transactional` in `application` only defines the boundary. It does not replace `save`.

## Immutable collections

- Return `List.copyOf(...)` or `stream.toList()`. Never return an internal `ArrayList`.
- `Policy` keeps private mutable lists and exposes `versions()` and `movements()` as immutable copies. The
  only way to add one is `endorse` or `cancel`.
- Return an empty list, never `null`.
- JPA entities are the exception: Hibernate needs mutable collections. They stay inside
  `infrastructure/persistence` and the mapper copies them.

## SOLID, applied here

| Principle | In this code |
|---|---|
| Single responsibility | One class per use case. Calculation, persistence and HTTP change for different reasons |
| Open/closed | Rates, limits and review thresholds are data. Changing one does not change code |
| Liskov | Prefer composition. No inheritance between domain classes |
| Interface segregation | Ports contain only the methods a use case needs |
| Dependency inversion | `domain` owns the repository interfaces, `infrastructure` implements them |

## Patterns

| Pattern | Decision |
|---|---|
| Ports and adapters, repository, factory method | Use |
| Specification | Use for the R07 review rule: each condition is separate and gives its reason |
| Strategy | Not for business types. They differ in a number, not in behavior |
| State | Not for status. There are few states and simple guards |
| Generic base services, custom frameworks | Never |

A pattern needs a problem that exists today. Name it in the design, or do not use it.

## Contracts

- Implement the OpenAPI contract. API payloads are records in `infrastructure/web`, separate from the
  domain.
- Amounts are strings with two decimals (`"1050.00"`), so JavaScript never rounds them.
- Bean Validation checks format in web payloads. The domain checks business rules.
- Business errors extend `BusinessRuleViolation` with a stable code. One `@RestControllerAdvice` turns
  every error into RFC 9457 problem details.
- Changes to a policy require `If-Match` with the version the agent saw. Outdated: `412`.

## Code

- Methods do one thing. Prefer early return to nesting.
- Names come from the client's glossary: policy, quote, endorsement, premium movement.
- Return `Optional` for a possible absence. Never use it for fields or parameters. Never return `null`.
- Never catch an exception only to log it or to ignore it.
- Comments explain why, not what. No commented-out code.
- No Lombok: records cover most of it, and aggregates should show their behavior.
- Disable Open Session in View. Lists use projections, never load aggregates in a loop.
