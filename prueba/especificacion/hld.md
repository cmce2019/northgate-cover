# High-level design

- One Spring Boot application with three modules (`quoting`, `policy`, `rating`), one PostgreSQL database, one Angular page.
- Every rule and amount is in the Java domain. The database protects past movements and allows one policy per quote.

It runs on one machine with Docker: `./run.sh`. More instances: [How it scales](#how-it-scales). [Rules](spec.md), [reasons](adr/).

## Containers

```mermaid
flowchart LR
  B[Browser: Angular] -->|one published port| N[Nginx: SPA, /api, limits, balancing]
  N -->|REST /api/v1| A1[Backend, instance 1<br/>Spring Boot]
  N -->|REST /api/v1| A2[Backend, instance 2<br/>Spring Boot]
  A1 -->|SQL| P[(PostgreSQL)]
  A2 -->|SQL| P
  M[Migrations: runs once, then ends] -->|SQL, as the owner| P
  N -.->|/auth| K[Keycloak]
  A1 -.->|public keys| K
  A2 -.->|public keys| K
```

Both instances are identical and keep no state. Inside each one:

```mermaid
flowchart LR
  N[Nginx] -->|HTTP| C[Controllers<br/>presentation]
  subgraph backend [One backend instance]
    C --> U[Use cases<br/>application]
    U --> D[Business rules<br/>domain]
    U -->|repository interface| R[Persistence<br/>persistence]
  end
  R -->|SQL| P[(PostgreSQL)]
```

## Modules

| Module | Offers in `contract` | Owns |
|---|---|---|
| `rating` | Premium of a type and value, rates, limits | Rates, loading, minimum |
| `quoting` | `QuoteConversion` | `Quote`, review rule, `quote*` tables |
| `policy` | Nothing | `Policy`, versions, movements, idempotency, search, `policy*` tables |

- `policy` uses `quoting` and `rating`. `quoting` uses `rating`. Never the tables of another module.
- `com.northgate.app` joins them: start, clock, errors, filters, current agent. No module may use it.
- `com.northgate.shared` is for all, such as `Money`.

## Layers

| Layer | Maven project | Example | Job |
|---|---|---|---|
| Controller | `presentation` | `PolicyController` | Check the format, call one use case |
| Use case | `application` | `EndorsePolicy` | Open the transaction, load, call the domain, save |
| Business rules | `domain` | `Policy`, `Term` | Decide what is allowed and calculate. No Spring, no JPA |
| Database | `persistence` | `JpaPolicyRepository` | Implement the repository interface of `domain` |

- All projects: [ADR-010](adr/010-one-project-per-layer.md). The compiler checks the direction of the layers, and ArchUnit the modules.
- The version is in the address, `/api/v1`. `ApiVersions` has the supported ones, today only 1.

## Changing a policy

| Change | What `Policy` does |
|---|---|
| Endorse | Checks state and dates, then asks for the premium, so the first broken rule gives the error. Adds a version and a movement |
| Cancel | Adds an opposite movement for each endorsement dated after the cancellation, newest first. Then the `CANCELLATION` movement, a refund of the premium in force on that date |

- Nothing is removed or recalculated. A reversed version only gets the mark `reversed`.
- In force on a date: the version with the highest number that is not reversed and has started. None outside the term or from `cancelledFrom`.
- Only `Policy` decides the state of a version (`IN_FORCE`, `SCHEDULED`, `NOT_IN_FORCE`, `REVERSED`), never the page.
- Pro rata: `amount x days remaining / days in term`, `HALF_UP`, two decimals, from annual premiums already rounded. Multiply first, divide once.

Issuing changes a quote and a policy in one transaction: `QuoteConversion` locks the quote, checks it and marks it as issued. Then `IssuePolicy` saves the policy, version 1, the movement and the key. A second issue gets `QUOTE_ALREADY_ISSUED`.

## Concurrency and repeated requests

| Danger | Answer |
|---|---|
| Two changes at once | `select ... for update` on the policy or quote. The database also has `@Version` and a unique `policy.quote_id`: `CONCURRENT_CHANGE` |
| A change of old data | `If-Match` must have the current `ETag`, or `POLICY_CHANGED` |
| The same request twice | `Idempotency-Key`, unique by agent. A repeat returns the current policy, the original status and `Idempotency-Replayed: true` |
| A read during a save | One SQL statement reads the whole policy, so it never mixes two states |

- Order of a change: lock, key, `If-Match`, rules. A retry has an old `If-Match`, so the key goes first. An issue looks for the key before the lock.
- A review and a new quote have no key. A repeated review gives `QUOTE_ALREADY_REVIEWED`. A repeated creation can add a quote.
- After a `503` the change may be stored. Send it again with the same key.

| Limit | Value | Error |
|---|---|---|
| Wait for a lock | 3 s | `CONCURRENT_CHANGE`, rarely `SERVICE_UNAVAILABLE` |
| Transaction | 5 s | `SERVICE_UNAVAILABLE` |
| Connection, answer of the database, answer of an instance to Nginx | 2 s, 6 s, 10 s | `SERVICE_UNAVAILABLE` |
| Each instance: connections, saves at once | 10, 5 | `SERVICE_UNAVAILABLE`. Reads always have connections |

## Data

| Table | Content |
|---|---|
| `quote` | Input, premium, applied rates, creator, `valid_until`, review, policy ID and number, `version` |
| `quote_review_reason` | Reason code and threshold of that quote |
| `policy` | Number, unique `quote_id`, name, type, term, `cancelled_from`, `version` |
| `policy_version` | Number, insured value, annual premium, applied rates, `effective_from`, `reversed` |
| `premium_movement` | Number, type, effective date, signed amount, reason, author, `recorded_at`. Only inserts |
| `idempotency_record` | Agent, key, operation, hash of the request, policy ID |

- A trigger blocks `UPDATE`, `DELETE` and `TRUNCATE` on movements. The owner of the database can still remove it.
- The backend connects as `northgate_app`: it reads, adds, and updates only the columns that change. It deletes nothing and owns no table.
- A separate step creates the tables as their owner, then ends. The backend never has that password.
- Expired is calculated from the date, never stored.
- Migrations: `db/migration/V<yyyyMMddHHmm>__<module>_<description>.sql`.

## Configuration

In `resources/config/`. A missing value stops the start of the API.

| File | Content |
|---|---|
| `rating.yaml` | Rates, threshold 500000, factor 1.10, minimum 150.00, insured value limits |
| `quoting.yaml` | 30 days of validity, 60 days ahead |
| `review.yaml` | High value 1000000, high risk 500000, for `RESTAURANT` and `WORKSHOP` |

Environment: `DB_*`, `NORTHGATE_TIME_ZONE` (default `Europe/Madrid`), `OIDC_ISSUER_URI`, `OIDC_JWK_SET_URI`, `OIDC_AUDIENCE` (default `northgate-api`).

## Login

- Keycloak runs behind Nginx. The page logs in and sends the token. The API verifies it, with its audience and the role `agent`.
- The author of a change is the `sub` and `name` of the token. Nothing else in the request counts.
- The API reads the public keys again only when a token names an unknown one. This ends after 3 s, and requests at the same moment share it. Without an answer it is `503`, not `401`, as the session may be good.

## Logging

Logs are for finding problems. The audit trail is `premium_movement`. [How to read them](../src/backend/README.md#logs).

| What happens | Level |
|---|---|
| Request or saving transaction that ends well, or is rejected by a rule | `INFO` |
| Conflict (409, 412) or failure (5xx) | `WARN` |
| Unexpected error | `ERROR`, once, with the cause |

- The API and the requests in Nginx: JSON, one object per line. `correlationId` joins the line of Nginx, the lines of the API and the error that the agent sees.
- Never in a log: request bodies, query strings, names, reasons, comments or tokens.

## Data protection

No email, phone, address or bank data is stored. Only invented data is used.

| Data | Protection |
|---|---|
| Business name, maybe of a person | Not encrypted, because R06 searches in it |
| ID and name of the agent | Needed for NFR1. Logs have only the ID |
| Reason and comment | The page asks not to write personal or health data |

To remove a customer's name, the owner of the database replaces it in `quote` and `policy`. A reason that names a person cannot be changed.

## Frontend

| Path | Content |
|---|---|
| `api/` | `schema.ts`, generated from `openapi.yaml` |
| `core/` | Errors, login, layout, reference data. An error code without a message does not compile |
| `shared/` | Amounts, dates, status label, grid of the lists |
| `features/quotes/` | `/quotes`, `/quotes/new`, `/quotes/:id` |
| `features/policies/` | `/policies` (also `/`), `/policies/:id` |

## How it scales

More instances answer more requests, without a change in the code. An instance keeps no state: the login is in the token of each request, and the keys, revisions and locks are in PostgreSQL.

| Instances | Reads a second | 95% are faster than |
|---:|---:|---|
| 1 | 38 | 2.7 to 3.0 s |
| 2 | 65 | 1.5 to 1.6 s |
| 4 | 93 | 1.1 to 1.3 s |

Measured with Docker on one computer: 50 users without pauses, 100,000 policies, 0.3 processors for each instance and 1.5 for PostgreSQL. All instances share one database, so four are not four times as fast.

**Interested in how it scales?** The branch [`extras`](https://github.com/cmce2019/northgate-cover/tree/extras/extras) runs the same code on Kubernetes and Azure, and explains how to add instances. It is an extra, not part of the assessment.

## Run and verify

| Command | Does |
|---|---|
| `./run.sh` | Builds, starts and prints the URL. Keeps the data |
| `./run.sh demo` | Also adds demo data to a copy without quotes |
| `./run.sh agents` | Prints the two demo agents and their passwords |
| `./run.sh stop`, `./run.sh reset` | Stops, or also deletes containers, images and data |
| `./verify.sh` | All the checks below. Only the layers and modules: `./verify.sh architecture` |
| `./verify.sh backend` | Format, likely bugs, method size, all Java tests, and mutation tests (PIT) of the business rules, at least 85% |
| `./verify.sh frontend` | Generated types, format, lint, build, unit tests |
| `./verify.sh browser` | Browser tests on a temporary copy of the application |

- Only Nginx publishes a port, 8080. Passwords are random for each copy, in `.local/`, which Git ignores.
- Maximum for a method: complexity 10, and 40 lines in Java or 60 in Angular.
- [Where the tests are](../src/README.md#run-the-tests).
- Java 25, Spring Boot 4, Angular 22, PostgreSQL 18, Nginx and Keycloak, in locked versions.

## Accepted limits and risks

| Limit | Why it is acceptable |
|---|---|
| A scheduled endorsement cannot be undone. Until its date it blocks every change dated before it, except a cancellation | An assumption (A9), not a requirement. The amounts stay right |
| Endorsements above the review thresholds are not reviewed | R07 covers quotes |
| After `Log out` a copied access token works up to 6 minutes more | It lasts 5 minutes, and clocks can differ by 1 (A29) |
| A login key that Keycloak withdraws stays trusted until the API restarts, or until a token names a key that it does not know | The API keeps the keys, so that it still works while Keycloak is stopped. After a stolen key: restart the API |
| `Log out` cannot end the session while Keycloak is stopped | The page shows no data, says so, and offers `Log out again` |
| Only `http://localhost:<port>` works, not `127.0.0.1` | Tokens name their address |
| Wrong passwords can block the login of an agent for 1 to 15 minutes | Against guessed passwords. Open sessions go on |
| After a restart of the database or Keycloak, one instance can answer 503 for some seconds | It recovers by itself. Nothing is lost |
| While one policy is stuck, other saves on that instance may get `SERVICE_UNAVAILABLE` for a few seconds | Reads go on. Send the request again |
| A quote that is sent again after a lost answer is stored twice | A quote binds nobody, and each one gives at most one policy. Only issuing and changing a policy have an `Idempotency-Key` |
| Agents behind one internet address share the limit of 50 requests per second | Enough for one office |
| The total of a list and its rows are read one after the other | The next load corrects it |
| Search uses a trigram index, and pages use `OFFSET` | Fine for thousands of policies |
