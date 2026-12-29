# High-level design

- One Spring Boot application with three modules (`quoting`, `policy`, `rating`), one PostgreSQL database, one Angular application.
- Every rule and amount lives in the Java domain. The database protects what must never change: movements and one policy per quote.
- Built for change, not for scale. Growth paths are written as triggers in the [ADRs](adr/), not implemented.

Input: `spec.md`, `openapi.yaml`, `decisions.md`, `.claude/rules/`. This file adds only what they leave open.

Since S64 `deploy/`, `infra/` and `docs/` are in `extras/`. Before that they were in the root, so the stories, the ADRs, `decisions.md`, `ai-log.md` and the plans in `spec.md` name them there.

## Containers

```mermaid
flowchart LR
  B[Browser: Angular] -->|one published port| N[Nginx: SPA, /api, limits, balancing]
  N -->|REST /api/v1| A1[Backend, instance 1<br/>Spring Boot]
  N -->|REST /api/v1| A2[Backend, instance 2<br/>Spring Boot]
  A1 -->|SQL| P[(PostgreSQL)]
  A2 -->|SQL| P
  M[Migrations: runs once, then ends] -->|SQL, as the owner| P
  N -.->|/auth, from E18| K[Keycloak]
  A1 -.->|public keys, from E04| K
  A2 -.->|public keys, from E04| K
```

Each instance is the whole backend, and both are identical. Inside each one, only the persistence layer talks to the database:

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

The arrows show calls. See [Layers inside a module](#layers-inside-a-module). In this file "API" means this backend, called `api` in `compose.yaml`.

| Component | Covers |
|---|---|
| Angular application | Goal, R01-R07, NFR2 |
| Nginx | One origin, errors in one format when the API is down (NFR2), request limits (RISK-7) |
| Backend (`api`), two instances | R01-R07. Two instances prove that it keeps no state (RISK-5) |
| PostgreSQL | R02 once per quote, NFR1 unchangeable movements |
| Migrations, from S16. Same image as the backend | The backend never has the password of the owner of the tables (RISK-11) |
| Keycloak, from E18 | NFR1 reliable author (RISK-2). It keeps nothing: each start reads the realm from its image |

## Risks

| ID | Risk | Answer |
|---|---|---|
| RISK-1 | Stories cannot be built in parallel or checked without a running base | E01 |
| RISK-2 | The author of a movement is not proven | E18, E19, E04, S33, S34, S35 |
| RISK-3 | Checks pass only on one machine | E05, E29, E30, S48 |
| RISK-4 | The deployment is tied to Compose, and nobody knows which version runs | E06, E08, E09, E20, E21, E22, E23, E24, E26, E27, E28, E34, E35, S50 |
| RISK-5 | Nobody knows how it behaves with many users | Two instances in E01, lists with an index in S24, measured with `/load-test`. S10 is not in this delivery |
| RISK-6 | Vulnerable dependencies or failures nobody sees | S09, S14, S15, S61, S62. E07 is not in this delivery |
| RISK-7 | One client exhausts the API | Limit in Nginx, E02 |
| RISK-8 | A reviewer cannot run or understand the delivery | S08, S09, E27, S51, S53, S61, S64 |
| RISK-9 | Several agents write the code, and its quality and style drift apart | E12, E14, S21, S27, S36, S37, S38, S40, S41, S42, S43, S44, S45, S46, S47, S55, S60, S63 |
| RISK-10 | A check fails for a reason that is not the code, such as a taken port or a database that is just coming back | E15, E16, E17, E29, E30, E31, E33, E36, S07, S14, S52, S65 |
| RISK-11 | Someone who controls the backend changes the history, or personal data ends where nobody expects it | S16, S14, E13 |
| RISK-12 | The application works, but an agent or a reviewer finds it hard to read and does not trust it | S18, S22, S23, S25, S26, S28, S29, S31, S32, S39 |

## Backend

```mermaid
flowchart TD
  app[app: composition root] --> policy
  app --> quoting
  policy -->|quoting.contract| quoting
  policy -->|rating.contract| rating
  quoting -->|rating.contract| rating
```

`com.northgate.app` is the composition root, not a module. It holds what belongs to no module: main class, `Clock` bean, error
advice, correlation filter, and the adapters of `CurrentAgent` and `IdGenerator`. It may implement ports of the modules. Nothing
depends on it. ArchUnit allows exactly that: `app` may use the `port` package of a module, never its domain or its database.
`shared` stays limited to `Money` and error types, so `quoting` and `policy` each declare the small ports they need. From S55 there is one exception, `com.northgate.shared.validation` in `presentation`: the checks of typed texts and dates that both modules use.

| Module | Public `contract` | Owns |
|---|---|---|
| `rating` | `PremiumRating`, `RatedPremium`, `AppliedRating`, `RatingReference`, `BusinessType` | Rates, loading, minimum, insured value limits |
| `quoting` | `QuoteConversion`, `ConvertedQuote` | `Quote`, review rule, `quote*` tables, reference data endpoint |
| `policy` | none | `Policy`, versions, movements, idempotency, search, `policy*` tables |

### Layers inside a module

| Layer | Project | Example | Its only job |
|---|---|---|---|
| Controller | `presentation` | `PolicyController` | Receive HTTP, check the format, call one use case, turn the result into the response |
| Use case (service) | `application` | `EndorsePolicy` | Open the transaction, load, call the domain, save |
| Business rules | `domain` | `Policy`, `Term` | Decide what is allowed and calculate the amounts. No Spring, no JPA |
| Database | `persistence` | `JpaPolicyRepository` | Implement the repository interface that `domain` owns |

The package `contract` of a module (`api` until S37) is not a service layer and has nothing of the REST API. It has the few interfaces and records that other modules may use.
`rating` has no controller and no database, and `policy` has no `contract`. The names are examples: a story may choose a better one.

From S21 each layer is a Maven project ([ADR-010](adr/010-one-project-per-layer.md)), so the compiler checks its direction. Inside a project, a class is in `com.northgate.<module>.<what it is>`. The names are the ones after S37, which removed the layer from the package:

| Project | Folders of a module |
|---|---|
| `domain` | `model`, `error`, `repository`, `contract`, `review` and `service` of `rating`. Also `shared` |
| `application` | `service`, one class for each action, and from S60 `PolicyFactory`, which makes a new policy (RISK-9). `command`, `result`, `port` |
| `infrastructure` | Settings, clock, ids and current agent, from `app` |
| `persistence` | `entity`, `jpa` |
| `migrations` | The migrations |
| `presentation` | `controller`, `request`, `response`, `validation`. Also `app`: errors, filters and the version of the API. From S55 also `shared/validation` |
| `bootstrap` | `configuration`, and the start in `app` |

An endorsement goes through every layer:

```mermaid
sequenceDiagram
  participant C as PolicyController
  participant U as EndorsePolicy
  participant R as PolicyRepository
  participant P as Policy
  participant T as PremiumRating (rating.contract)
  C->>U: command
  U->>R: load and lock the policy
  U->>P: endorse(insuredValue, date, reason, author, today, rating)
  P->>T: rate(type, insuredValue)
  T-->>P: annual premium
  P->>P: new version and movement
  U->>R: save
  U-->>C: updated policy
```

The use case also checks the repeated key and `If-Match`, see Concurrency. ArchUnit fails the build if a controller uses a repository (ARC-4), `domain` uses
a framework (ARC-2), a transaction is opened outside `application` (ARC-5), or a dependency points outward (ARC-1).

Interfaces between modules, fixed so that stories can be built separately:

```java
// rating.contract
interface PremiumRating { RatedPremium rate(BusinessType type, Money insuredValue); }  // INSURED_VALUE_OUT_OF_RANGE
record RatedPremium(Money annualPremium, AppliedRating applied) {}
record AppliedRating(BigDecimal ratePerThousand, Money loadingThreshold, BigDecimal loadingFactor, Money minimumPremium,
                     boolean loadingApplied, boolean minimumApplied) {}
interface RatingReference { Map<BusinessType, BigDecimal> ratesPerThousand(); Money minInsuredValue(); Money maxInsuredValue(); }

// quoting.contract: joins the caller's transaction, locks the quote, checks it, marks it as issued
interface QuoteConversion { ConvertedQuote convert(UUID quoteId, UUID policyId, String policyNumber); }
record ConvertedQuote(UUID quoteId, String businessName, BusinessType businessType, Money insuredValue, LocalDate startDate,
                      RatedPremium premium) {}

// shared
record Money(BigDecimal amount) { /* scale 2, HALF_UP. static of(String), plus, minus, negate, compareTo */ }
abstract class BusinessRuleViolation extends RuntimeException {
  // String code(), ViolationKind kind(), Optional<String> field(), Map<String, String> params()
}
enum ViolationKind { RULE, NOT_FOUND, CONFLICT, STALE }   // 422, 404, 409, 412. Only the web layer knows the status
```

### Version of the API

From S36. Spring chooses the method by the version in the address, `/api/v1/…`. `ApiVersions` in `presentation` has the prefix and the supported versions, today only 1. A controller says its own path and its version. The page has the prefix once, in `core/api-address.ts`.

A version 2 of one endpoint is one more method, with `version = "2"`, and `"2"` in `ApiVersions`. The other endpoints stay in version 1 and give `404` in version 2. In `openapi.yaml` the new path has its own `servers`, and the old one is `deprecated`.
`StandardApiVersionDeprecationHandler` of Spring can tell callers when the old one ends.

### Domain

| Type | Behaviour |
|---|---|
| `Quote` | `Quote.create(id, request, creator, now, today, rules, ReviewRule reviewRule, PremiumRating rating)` (`reviewRule` from S07), `review(decision, comment, agent, now, today)`, `convert(policyId, number, today)`, `status(today)` |
| `Policy` | `Policy.issueFrom(id, number, convertedQuote, author, now, movementIds)`, `endorse(insuredValue, effectiveDate, reason, author, now, today, movementIds, PremiumRating rating)`, `cancel(effectiveDate, reason, author, now, today, movementIds)`, `status(today)`, `versionInForceOn(date)`, `noPremiumReasonOn(date)` and `versionStatesOn(date)` (S05), `versions()`, `movements()` |
| `Term` | `startingOn`, `days`, `daysRemainingFrom`, `proRata(Money, LocalDate)` |

- `now` is the recording time in UTC. `movementIds` is a `Supplier<MovementId>`, because a cancellation can add several movements.
- The version in force on a date is the one with the highest number whose `effectiveFrom` is not after it. This also decides between
  two changes on the same day. There is none outside the term or from `cancelledFrom`, so a version that starts on that date is not reversed, but never comes into force.
- Only `Policy` decides the state of a version: `REVERSED`, `IN_FORCE`, `SCHEDULED` if it starts later and is in force on its own first day, or `NOT_IN_FORCE`.
  The API sends it as `state` of each version, in place of `inForceToday` and `reversed`, and the page only translates it (S05).
- `Quote.create` and `Policy.endorse` receive the `PremiumRating` interface, not a premium, and call it only after their own checks of
  state and dates. `rate` rejects a value outside the limits, so calling it earlier would return the wrong error. The use case passes
  the interface and never calls it.
- `Policy.cancel(date, ...)` adds one movement for each endorsement dated after `date`, newest first: type `ENDORSEMENT`, the opposite amount, the
  same effective date. Then it adds the `CANCELLATION` movement, from the premium of `versionInForceOn(date)`. It never recalculates the
  reversed amounts, and never removes a version or movement. All of it is one change of the aggregate and one transaction.
- `policy_version.reversed` is stored. A cancellation sets it for the versions it reverses, and so would undoing an endorsement (S12, not in this delivery).
  `versionInForceOn` ignores reversed versions from S05, and the date of the latest endorsement from S12. A version is never reversed twice.
- Proportional amounts start from annual premiums already rounded to two decimals. They multiply first and divide once: `amount x days remaining / days in term`, `HALF_UP`, two decimals.
- The expected amounts are in the tests of the domain: `PremiumCalculatorTest`, `TermTest`, `EndorsementTest` and `CancellationTest`.

### Issuing

The only use case that changes two aggregates, because a quote must become at most one policy.

```mermaid
sequenceDiagram
  participant W as Web
  participant I as IssuePolicy (policy)
  participant Q as QuoteConversion (quoting)
  participant D as PostgreSQL
  W->>I: quoteId, key
  I->>D: begin, look for the key
  I->>Q: convert(quoteId, policyId, number)
  Q->>D: select quote for update
  Q->>Q: Quote.convert checks its state and dates
  Q-->>I: ConvertedQuote
  I->>D: save policy, version 1, movement, key. commit
```

### Concurrency and repeated requests

1. The use case locks the aggregate (`select ... for update`), then looks for the idempotency key, then checks `If-Match`, then the
   rules. A retry has an old `If-Match`, so the key must be checked first. An issue looks for the key before it locks the quote. `QuoteConversion` fails with
   `QUOTE_ALREADY_ISSUED` after waiting for the lock: the use case then looks for the key again in a new transaction before
   answering, so two simultaneous requests with the same key get the same policy.
2. `idempotency_record` is unique by agent and key, and stores the operation, a hash of the path and the values of the body, and the policy ID. A repeat
   returns the current state of that policy, the original status and `Idempotency-Replayed: true`. Records are kept.
3. The database is the last defence: `policy.quote_id` is unique, and aggregates have `@Version`. These errors become
   `CONCURRENT_CHANGE`. The persistence adapter turns a repeated unique key into `DuplicateKeyException`, because Hibernate does not distinguish it.
4. `ETag` is the aggregate version in quotes, for example `"1"`. It grows by one with each endorsement or cancellation. Hibernate does not do that by itself when only a version and a
   movement are added, and a forced increment can add two: see the tables in `stories/S03.md` and `stories/S04.md`.
5. Every wait has a maximum (S13): 3 s for a lock, 5 s for a transaction, 2 s for a connection, 6 s for an answer of the database. Each API instance has 10
   connections and runs at most 5 saves at once, so saves that wait for one policy never stop the reads. Nginx waits at most 10 s for an instance. A lock that
   does not come gives `CONCURRENT_CHANGE`, every other limit `SERVICE_UNAVAILABLE`. If several saves wait for one lock, PostgreSQL rarely
   reports its limit as a cancelled statement, and that is `SERVICE_UNAVAILABLE` too (S49).
6. Every `save` of a repository writes at once, and the commit only confirms. A commit that fails gives `SERVICE_UNAVAILABLE` for every save (S13), a cancelled one only since S49. After a 503 the change may have been stored: the same key tells.
   A review and a new quote have no key: a repeated review gives `QUOTE_ALREADY_REVIEWED`, and a repeated creation can add a second quote.
7. A read takes no lock, so everything of a policy is read by one statement (E25). With several, a change saved in between mixes two states. Reads under the lock may use several.

### Data protection

The best protection is to store little: no email, phone, address or bank data. Only invented data is used until there is a decision about real data.

| Data | Where | Protection |
|---|---|---|
| Business name. It can be the name of a person | `quote`, `policy` | Never in logs. Replaceable without touching a movement |
| ID and name of the agent | Movements and reviews | Needed for NFR1. Logs have only the ID |
| Reason and comment, free text | Movements and reviews | The page asks not to write personal or health data (S16). Never in logs (S14) |

- The backend uses `northgate_app`, which can read and add, and update only the columns that change. It deletes nothing and owns no table. A separate step
  creates the tables with the owner, runs once and ends, so the backend never has that password (S16).
- To remove a customer's name, the owner of the database replaces it in `quote` and `policy`. Amounts, dates and movements stay. A reason that names a person
  cannot be changed: this is the price of a history that nobody can alter, and why the page warns.
- The business name is not encrypted by column, because R06 searches by part of it. Azure encrypts the storage, and the connection there is encrypted (E13).

### Logging

Logs are for finding problems and can be deleted. They are not the audit trail: who changed a premium, when and why is in `premium_movement` (NFR1).

| What happens | Level | Written by |
|---|---|---|
| Request completed or rejected by a rule | `INFO`, with the error code if there is one | `RequestLog` in `app/web`, called by `CorrelationFilter` (S14) |
| Request answered with 409, 412 or 5xx | `WARN`, with the error code | The same |
| Unexpected error | `ERROR`, once, with the cause | `ProblemAdvice` (E02) |
| Transaction that saves ends | `INFO` if committed or rejected by a rule, `WARN` for a conflict or a failure. With `outcome` and the IDs it changed | Adapter of `OperationLog` in `app` (S15) |
| Request answered by Nginx itself, such as 429 | Line of the Nginx access log | Nginx (S14) |

- JSON on the console, one object per line, except the start messages of Nginx and the log of PostgreSQL. `correlationId` joins the line of Nginx, the lines of the API and the error the agent sees.
  Nginx writes the ID of the answer, so this is also true when Tomcat rejects a request and the API has no line.
- To follow one change: `correlationId` joins all the transactions of a request, `idempotencyKey` joins a request and its retries, and `policyId` or
  `quoteId` joins everything that happened to one policy or quote. `movementIds` leads to the audit trail in the database.
- `domain` and controllers do not log. A use case that saves reports its operation and IDs to the port `OperationLog`, and never uses a logger. The line is
  written after the transaction ends, so a log never says that something was saved when it was rolled back. When the commit itself fails the line says `UNKNOWN`: Spring
  reports a rollback also when the database stored the change and only its answer was lost.
- An error is thrown, and logged once where it is answered.
- Never in a log: request bodies, query strings, business names, reasons, comments, agent names or tokens.
- No log server in this delivery. `./logs.sh` copies the console output of all API instances into `logs/applog.txt`, for the local copy and for development (S61). Splunk, or any tool that collects the console output of containers, can index the JSON without a change in the code.
- For production on AKS, a person can send the lines of the API to Log Analytics with a switch of `extras/infra/aks`, which is off by default (S62). It costs money, and keeps the ID of each agent in Azure for up to 30 days.

### Data

| Table | Content |
|---|---|
| `quote` | Input, premium, applied rating, creator, `valid_until`, review state and result, policy ID and number, `version` |
| `quote_review_reason` | Code and threshold used for that quote |
| `policy` | Number, unique `quote_id`, name, type, term, `cancelled_from`, `version` |
| `policy_version` | Number, insured value, annual premium, applied rating, `effective_from`, `reversed` (added by S04) |
| `premium_movement` | Number (order in which it was recorded), type, effective date, signed amount, reason, author ID and name, `recorded_at`. Insert-only by trigger |
| `idempotency_record` | See above |

- No foreign key from `policy.quote_id` to `quote`: modules do not read each other's tables. Sequence `policy_number_seq` gives the number.
- The trigger blocks `UPDATE` and `DELETE` per row and `TRUNCATE` per statement. Someone who owns the table can still remove it.
- `GET /policies/{id}` loads the aggregate, not a query port: it returns the same body as a change, and `Policy` decides the state of each version. Query ports
  are for lists.
- Expired is never stored. Search turns a status into date conditions in the persistence adapter, and one test checks that the
  result agrees with `Policy.status` on the days around every limit.
- Migrations are in one folder, `db/migration/`, with the module in the name: `V<yyyyMMddHHmm>__<module>_<description>.sql`, with `quoting`, `policy` or `app`. The ones from before S20 keep their old names, and until S20 is built those of a module are in `quoting/` or `policy/`. A migration that adds a table or a column that changes gives
  its own permission.
  Parallel stories can merge an older timestamp after a newer one, so `spring.flyway.out-of-order=true`: a database with kept data still
  gets it. A migration may depend only on migrations of stories in its `depends_on`.

### Configuration

| File in `resources/config/` | Content |
|---|---|
| `rating.yaml` | `northgate.rating`: rates, threshold 500000, factor 1.10, minimum 150.00, insured value limits |
| `quoting.yaml` | `northgate.quoting`: 30 days of validity, 60 days ahead |
| `review.yaml` | `northgate.review`: `high-value-threshold: 1000000`, `high-risk-threshold: 500000`, `high-risk-types: RESTAURANT, WORKSHOP` |

`application.yaml` imports the three from E01 as optional files. Their properties are validated at startup, so a missing value stops
the API. Environment: `DB_*`, `NORTHGATE_TIME_ZONE` (default `Europe/Madrid`), and from E04 `OIDC_ISSUER_URI`, `OIDC_JWK_SET_URI` and `OIDC_AUDIENCE` (default `northgate-api`).
`compose.yaml` passes them to the API, except the audience. `app` offers the time zone as a `ZoneId` bean: use cases get "today" from it and `Clock`.

### The agent, from E04

`TokenAgent` in `app` implements `CurrentAgent` from the access token that the API verified: `id()` is `sub` and `name()` is `name`. It reads nothing else of the
request, because an unverified header would look like proof. The port returns both as text, not a domain type, because `app` may not
use the `domain` of a module. `quoting` and `policy` each declare it with the same two methods, so one class implements both. `GET /agent` (S22) shows this agent, and the header of the page takes the name from the login (E19).
To review as another agent, log in as the other demo agent. Before E04 the agent was a name in the configuration: older stories call this section "Agent before OAuth".

### Login, from E18

- **E18** adds Keycloak behind Nginx, with two demo agents. **E19** makes the page log in and send the token. **E04** makes the API verify it. Each one leaves `main` working.
- The issuer is the address of the browser, `http://localhost:<port>/auth/realms/northgate`. The API gets the public keys inside Docker, so it uses two addresses.
- An agent is the `sub` of the token, a fixed UUID in the realm. Rows with an ID that is not a UUID are from before the login (A28).
- Nginx lets through only the exact addresses of Keycloak that a login needs, and the clients that Keycloak adds itself are off (E18). The API checks the audience as a second line (E04).
- The API reads the keys again only for a token that names an unknown one. If Keycloak does not answer then, it is `503` and not `401`: a `401` would end a session that may be good. Known tokens never wait for Keycloak (E04). A reading of the keys ends after 3 s in total, also when nobody finds the address of Keycloak, so an API without keys answers `503` within 5 s (E29). From E33 requests that need the keys at the same moment share one reading and its result, good or bad. Until then only the first one waits for it, and the others get `503` after 1 s.
- `Log out` is a request of the page, which reads the answer, so an agent knows when it did not work. Then the browser goes to the logout address of Keycloak without a token, and Keycloak gives the last answer: its login page, or its question if this browser has a session. The page never opens the application by itself after `Log out`, because only Keycloak knows if there is a session (E19). It needs the login server on our own address.
- **Keycloak and Entra ID are two strategies in the page only** (`LoginProvider`, from E13), because two things differ there: whether the endpoints start with the issuer, and whether the page can read the answer to a logout. The API has none: it reads the same `sub`, `name` and `roles` from both, only the three `OIDC_*` settings differ, so two classes there would be equal.
- The passwords of the demo agents are random for each copy, in the same file as the ones of the database. `./run.sh agents` shows them.
- Java tests sign their own tokens and start no Keycloak. Browser tests use the one of their copy.

## Frontend

| Path | Content |
|---|---|
| `api/` | `schema.ts`, generated from `openapi.yaml` with `openapi-typescript`. `verify.sh frontend` fails if it is outdated |
| `core/errors/` | `error-messages.ts`: `Record<ErrorCode, ...>`, so a code without a message does not compile. HTTP interceptor and alert |
| `core/reference-data/` | Business types and limits from the API, for both features |
| `shared/` | Format of amounts and dates. From S18 also the status label and the wrapper of AG Grid for the two lists |
| `features/quotes/` | `/quotes`, `/quotes/new`, `/quotes/:id` with review and issue |
| `features/policies/` | `/policies` search, `/policies/:id` with history, endorse and cancel |

The home page `/` shows the state of the service in E01. It is `core/home/`, and it
uses `core/layout/service-status`. S06 deletes the page, redirects `/` to `/policies` in `app.routes.ts` and shows the same component in the
footer of `app.ts`, on every page. The text `Service: available` stays visible at `/`. A few tests of earlier stories change for this, see the list in `stories/S06.md`.
After issuing, the quote page navigates to the policy by URL, so the features do not import each other.

## Run and verify

| Command | Does |
|---|---|
| `./run.sh` | Builds and starts all, waits until healthy, prints the URL, exits 0. The first request then works. Runs again without losing data, and without changes it restarts nothing that works |
| `./run.sh stop`, `./run.sh reset` | Stops, or stops and deletes the containers, network, data and images of this copy. Both exit 0 when there is nothing |
| `./run.sh demo`, from S09 | As `./run.sh`, then adds the demo data, only to a copy without quotes. A second start of the API image for some seconds, with its own clock, sends the requests |
| `./run.sh agents`, from E18 | Prints the two demo agents and their passwords in this copy |
| `./verify.sh architecture` | Clean build, then tests tagged `architecture`. Prints the ARC ID of a broken rule. Needs Docker |
| `./verify.sh backend` | Format, likely bugs, length and complexity (E12), then all Java tests, and PIT on the project `domain` with at least 85% |
| `./verify.sh frontend` | Generated types are current, format (E12), lint, production build, unit tests |
| `./verify.sh` | The three above, then the browser tests on its own temporary copy of the application. From E31 it first downloads the base images that are missing, with three tries each |
| `extras/deploy/cluster.sh create northgate`, `extras/deploy/cluster.sh delete northgate`, from E06 | The application in a local `kind` cluster with one node, at port 28080 + slot. A second `create` finishes one that was stopped, and keeps the data: only `delete` deletes. Needs `kind`, `kubectl` and `helm`. Its access file is `.local/kind-<name>.kubeconfig`, never `~/.kube/config` |
| `extras/deploy/environment.sh create prod`, `… delete prod`, from E09 | The cluster `northgate-prod` with Argo CD, at port 28280 + slot. It runs what the branch `deployed/prod` says, which CI writes from E28 on. A second `create` finishes one that was stopped. Only a person uses it. The tests use the same command with the cluster `northgate` |
| `extras/deploy/environment.sh create dev`, `… delete dev`, from E22 | The same for `northgate-dev`, at port 28180 + slot, with the branch `deployed/dev` |
| `extras/deploy/aks/aks.sh create`, `… delete`, from E34 | Development in two halves: the page in the local cluster `northgate-aks-dev`, at port 28380 + slot, and the backend on an AKS that exists. `create` again renews its access of at most 24 hours. `delete` does not delete AKS. With `--rehearsal` the local cluster plays both parts. Only a person uses it with AKS. From E35: production in place of development, in the local cluster `northgate-aks-prod` |
| `extras/deploy/check-release.sh`, from E23 | Whether a commit of `main`, by default the last one, may enter `release`, and what it brings. Reads only the local copy of the branches |
| `extras/deploy/cluster.sh agents northgate`, `extras/deploy/environment.sh agents prod`, from E21 | The passwords of the two demo agents of that cluster |
| `NORTHGATE_IMAGES=<folder> ./verify.sh`, from E08 | Also leaves the three images that the browser tests used, if every check passed. For CI |
| `./verify.sh cluster`, from E28 | Only the tests with a cluster, as the job `verify-cluster` of CI runs them. It first downloads the base images and the one of the `kind` node, with three tries each |
| `extras/infra/check.sh`, from E20 | Format, `validate` and tests of Terraform with simulated providers, in Docker |

The checks of the workflow (E05), the manifests (E06) and Terraform (E20) are Playwright files in `prueba/tests/e2e/tests/ci/`, `kubernetes/` and `terraform/`, so `./verify.sh` runs them without a change. Their tools run in containers with a fixed version: a reviewer needs only Docker, JDK 25 and Node 24.
The tests with a cluster need up to 2.4 GiB more and 9 to 12 minutes, and with Argo CD about 3.1 GiB (E09), so they run only with `NORTHGATE_CLUSTER=1`. The harness sets it for the stories that change what runs in a cluster, by their ID (`harness.json`). Not for S64: with them its check does not fit in the 90 minutes of one check, so they ran separately ([S64](stories/S64.md#harnessjson)). E23 changes `extras/deploy/` and needs none. Without it each one is in the list of results as skipped, with the reason in its name.

Stories are built at the same time, each in its own worktree. The harness gives each one `HARNESS_SLOT` (1 to 90) and
`COMPOSE_PROJECT_NAME`, which contains the story ID. Without them the slot is 0 and `<name>` is `northgate`; with them `<name>` is
`COMPOSE_PROJECT_NAME`. The scripts always pass the full project name with `-p`. Two copies never share anything:

| | `run.sh` | Browser tests in `verify.sh` |
|---|---|---|
| Compose project | `<name>-<slot>-<checkout>` | `<name>-verify-<slot>-<checkout>` |
| Port, Nginx only | 8080 + slot | 18080 + slot |
| Image tag | `<commit>-<slot>-<checkout>` | `<commit>-verify-<slot>-<checkout>` |
| Data | Kept | Deleted before and after, with its images |

- `<checkout>` is the first 6 characters of the SHA-256 of the absolute path of the checkout. Two checkouts with the same slot share the
  port, so only one can run, but never the data.
- A test of `run.sh` uses its own slot + 100, and + 200 for a second copy. The tests of E02 that use up the request limit or stop the API use + 300,
  and the commands of the README + 400 (S08). The last two never run at the same time, to save memory, and from E18 the ones of `run.sh` wait too. These are ports 8180 to 8570, which no other copy uses. Never a fixed slot, because a
  parallel story may be using it, and never its own slot, because `reset` would delete the data of a person who is using the application. It
  removes its copies at the end, also after a failure.
- Each copy has its own PostgreSQL container and volume. Integration tests use Testcontainers with random ports. Only
  `PostgresContainers` creates their database (E15): it tries a start up to three times, each with another port. A start counts only when the
  database answers on its port (E17). A test is never retried.
- Base images come from Docker Hub, and Keycloak from `quay.io`, always by digest (E30). A download may be tried again, because the digest decides what arrives (E31).
- On Linux each container with a network adds an interface to the machine, and Chromium then gives up the requests of a page that loads. So the tests that start copies wait until the pages have ended (E05), and what is built beside them uses `--network=none` (E30).
- An API started by a Java test listens only on `127.0.0.1`, with a random port. Surefire sets `server.address` in `pom.xml` for all of them (S07), because
  on every address macOS can give a port that another program has on `127.0.0.1`. The product still listens on every address of its container.
- The database passwords, one for the owner and one for the backend (S16), are random, created on the first run in `.local/<project>.env`, which Git ignores. From E18 the ones of the two demo agents too. If the volume exists and the file
  does not, `run.sh` deletes nothing: it exits 1 and says that `./run.sh reset` deletes the data. Only `reset` deletes data of `run.sh`.
- `web` must start after the API, or it keeps the failures of the time without one and answers 503. Compose does that when it replaces an API container (`restart: true`, E16). When no API is running, because both were stopped,
  killed, removed or never started, `run.sh` stops `web` before `compose up` (S14). With one still running, `web` stays.
- `run.sh` sets `COMPOSE_BAKE=false` and `BUILDX_NO_DEFAULT_ATTESTATIONS=1` (E05). Without the first, Compose 2.37.0 to 2.38.2, which the runner of GitHub has, keeps the old containers after a change, and `reset` the images, both without an error. Without the second, 2.40.3 on Docker 29 replaces every container in each run.
- Clean build in `architecture`: evals apply and remove files in one folder, and an old `.class` file would hide the change.

### Where tests live

| Path | Owner | Content |
|---|---|---|
| `prueba/tests/unit/`, from S37 | Developer | Java tests without database and without Spring context |
| `prueba/tests/integration/`, from S37 | Developer | Java tests with a container or a Spring context |
| `prueba/src/frontend/src/**/*.spec.ts`, from S63 on `prueba/tests/frontend/**/*.spec.ts` | Developer | Components and services of the page |
| `prueba/tests/integration/com/northgate/acceptance/` | Verifier | HTTP tests of the API |
| `prueba/tests/architecture/` | Verifier | The ARC tests, and the checks of the files |
| `prueba/tests/e2e/` | Verifier | Own `package.json`. Run with `npm ci`, `npx playwright install chromium`, `BASE_URL=... npx playwright test` |
| `prueba/tests/evals/` | Verifier | `evals.json` and violation patches |

- `prueba/tests/pom.xml` is the only project with Java tests. The main `pom.xml` adds it when the folder exists (S37). Until S37 they are in `src/test` of each project and in `prueba/tests/backend`.
- Java acceptance tests start the application with Testcontainers on a random port and use only HTTP and SQL. They replace one bean,
  `java.time.Clock`, and from E04 the agent comes from a token that they sign.
- Browser tests cannot change the date. They reach "182 days left" by choosing a future effective date.

### When each ARC rule can be checked

| From | Rules |
|---|---|
| E01 | ARC-1 to ARC-8, ARC-11, ARC-12, ARC-13 as commands. Empty packages must not make them fail |
| E03 | ARC-14 applies, as a judge question: `RatingTable` and `RatingReference` have a map |
| S02 | ARC-9 and ARC-14 as commands: the first aggregate with movements exists. A judge question until then |
| E04 | ARC-15 as a command: the API verifies tokens. A judge question until then |
| Always | ARC-10 by a judge |

ARC-15 cannot pass before E04. If E04 is not built, the final report must show it as failed.

## Versions

Java 25. Latest stable Spring Boot 4, Angular, PostgreSQL and Nginx on the day E01 is built, then locked: Maven wrapper and parent version,
`package-lock.json`, images by version and digest.

### Checked before building

Tested on the development machine on 2026-12-23, so that E01 does not have to find them out. The last three on 2026-12-26:

| Fact | Consequence |
|---|---|
| `openapi-typescript` 7 accepts only TypeScript 5, Angular 22 needs 6. `npm install` fails | `"overrides": {"openapi-typescript": {"typescript": "$typescript"}}`. With it, the contract generates correctly |
| Node 25 is outside the versions that Angular 22 supports. Creating, building and testing an application work, with warnings | The scripts do not fail because of it. The image is built with Node 24, a supported version |
| The Docker engine cannot mount files from the temporary folder of the system, where the harness proves the evals | No bind mounts, in Compose or in tests. Configuration is copied into images |
| The PostgreSQL 18 image keeps its data under `/var/lib/postgresql`, not `/var/lib/postgresql/data` | The volume goes there. It runs with `user: postgres`, a read-only root and `tmpfs` in `/tmp` and `/var/run/postgresql` |
| Nginx 1.30 without root finds the API again after a stop and a start, and answers `503` in about 2 s meanwhile | `resolver 127.0.0.11 valid=5s`, `zone`, `resolve`, `proxy_connect_timeout 2s`, temporary paths in `/tmp` |
| NGINX Gateway Fabric 2.9.2 gives the limits and errors of `nginx/default.conf` with its snippets. Without API pods it answers with its own body until its errors are intercepted | E06 uses it and intercepts `413`, `429`, `502`, `503` and `504` |
| Kubernetes gives each pod variables for each `Service`. One called `db` sets `DB_PORT=tcp://…`, and the API does not start | `enableServiceLinks: false` in our workloads (E06) |
| NGINX Gateway Fabric refuses a path expression that starts with `^`, and adds it itself. Its gateway pod has no liveness probe and an init container without resources | The expression without `^`, and `nginx.patches` of the chart (E06) |
| `kind load` fails with an image that is pinned by digest | The node downloads PostgreSQL. Only our own images are loaded |
| Flyway refuses a database that has a migration it does not know, if its number is earlier than its own last one. With a later number it passes | A rollback needs `ignoreMigrationPatterns` in the job of the cluster (E09) |
| AKS does not support `Standard_B2s_v2` for the pool that every cluster needs | One `Standard_D4s_v5` (E10) |
| With two Docker machines on one Mac, a port that both publish goes to only one of them, without an error in the other | See the accepted limits |

## Code quality

`./verify.sh` stops a merge when one of these fails. Nothing else stops one.

| Question | Java | Angular |
|---|---|---|
| Are the layers and modules respected? | ArchUnit (E01) | Lint rule on imports (E12) |
| Is there a likely bug? | Error Prone, and compiler warnings are errors, except `serial` (E12) | Strict TypeScript, strict templates, strict lint (E01, E12) |
| Is a method too long or complex? | Checkstyle: at most 40 lines and complexity 10 (E12) | At most 60 lines and complexity 10 (E12) |
| Is the format the same everywhere? | Spotless (E12) | Prettier (E12) |
| Do the tests find real errors? | PIT, 85% in `domain` (E01) | The independent reviewer |

The same checks answer at three moments: the hook before a commit (format and lint, only what is staged), the hook before a push (`./verify.sh`), and the
merge or CI (`./verify.sh`). A hook can be skipped, so only the last one decides.

Claude Code hooks (`.claude/hooks/`) answer even earlier. After an agent edits a file they check its format, and the lint of Angular. Before a developer agent
finishes they check all its files, and for Java also length, complexity, Error Prone and warnings.

There is no coverage target: weak tests can reach it. SonarQube Cloud analyses each pull request and adds what the others do not have: duplicated code
and a history. It only informs, it never stops a merge. It gets the coverage from CI in E14: Java from all its tests, the page only from its unit tests. No script of the repository sends anything to it.

## Work plan

```mermaid
flowchart LR
  E01 --> E02 --> E03 --> S01 --> S02 --> S03 --> S04 --> S05 --> S08
  S05 --> S06 --> S08
  S06 --> S18 --> S08
  S07 --> S18
  S16 --> S18
  S31 --> S19
  S02 --> S07 --> S08
  S07 --> S05
  S08 --> E18 --> E19 --> E04 --> S09
  S03 --> S13 --> S14 --> S15 --> S08
  S04 --> S14
  S07 --> S14
  S14 --> S06
  S05 --> S16 --> S08
  S07 --> S16
  S14 --> S16
  S05 --> S15
  S07 --> S15
  S29 --> S11 --> S12
  E19 --> S11
  S17 --> S12
  E01 --> E05
  S23 --> E25 --> E05
  E01 --> E12
  E03 --> E15
  E15 --> E17
  S06 --> S20
  S16 --> S20
  S15 --> S21
  S20 --> S21 --> S08
  S18 --> S22 --> S23 --> S08
  S21 --> S22
  E01 --> E16
  S31 --> S17 --> S55
  S37 --> S55
  E05 --> E08 --> E28
  E09 --> E28
  E05 --> E14
  S37 --> E14
  S37 --> S60
  E18 --> E06 --> E09 --> E21 --> E11
  E04 --> E21
  E28 --> E22 --> E27
  E21 --> E22
  E28 --> E23 --> E27
  E21 --> E27
  E13 --> E27
  E10 --> E34 --> E35
  E27 --> E34 --> S50
  E34 --> S51
  S09 --> S51
  S11 --> S51
  S51 --> S53 --> S61
  E35 --> S61
  E35 --> S62 --> S65
  S15 --> S61
  E09 --> S61
  S61 --> S64
  S62 --> S64
  S55 --> S64
  S60 --> S64
  E23 --> S64
  E28 --> S64
  S64 --> S63
  S55 --> S63
  S45 --> S63
  S52 --> S63
  E22 --> E26
  E19 --> E26
  E18 --> E20 --> E10 --> E11
  E08 --> E13
  E04 --> E13
  E20 --> E13
  E05 --> E07
  S09 --> S10
  S08 --> S26
  S25 --> S26
  S25 --> S28 --> S29 --> S27
  S26 --> S29
  S26 --> S27
  S29 --> S31 --> S32
  S29 --> S39 --> S31
  S31 --> S09
  E04 --> S31
  S19 --> S32
  E04 --> S30
  E04 --> S33
  E04 --> S34
  E04 --> S35
  S12 --> S30
  S21 --> S24
  S23 --> S25
```

S03, S04 and S05 change `Policy` and its page, so they run one after another. S06 uses its `search` packages, one migration, the
start page, layout and routes, and some files of S05 and S07, so it waits for both. S07 uses only `quoting`, `features/quotes`, a pipe for times in `shared/`, three variables in `compose.yaml` and the descriptions of three text fields in `openapi.yaml`. S05 waits for that pipe. In `openapi.yaml` it adds `noPremiumReason`, and `state` in place of two fields of a version. Each story adds its own migrations. S13 and S14 use only the root package `app` and the configuration, also the one of Nginx. S14 also changes `compose.yaml` and `run.sh`, and waits for S04 and S07 because its test sends their requests. S06 waits for S14, whose settings keep the search text out of the logs. S16 waits for S14 because both change `compose.yaml` and `run.sh`, and shares no file with S06 or S15. S18 changes the look of every page, so it waits for S06 and also for S16, which changes three forms. S15 changes every use case that saves, so it waits for S05 and S07. E18, E19 and E04 are the login in three steps, one after another: E18 changes Compose and Nginx, E19 the page and E04 the API. They wait for S08, because they correct the README. S31, S17 and S19 change the contract, the web layer or the lists after them, and S19 and S32 the queries that S31 changes. S11 changes the forms that S29 touches and has to know a session that ended. S12 and S32 are specified only after the stories before them are built. The level of each story is in [spec.md](spec.md#priorities): the board starts a level only when the one before is finished. `openapi.yaml` already covers level 1.

## Environments and releases

A developer works with Compose. Development and production are two local `kind` clusters that only Argo CD changes: development runs what CI published from `main`, production what CI published from the branch `release` ([ADR-007](adr/007-gitops.md), E08, E28, E09, E22, E23).

```mermaid
flowchart LR
  PR[Push to main] --> CI[GitHub Actions<br/>verify.sh]
  CI -->|images main-sha| REG[(Registry ghcr.io)]
  CI -->|digests| DEVGIT[Branch deployed/dev]
  PR -->|a person merges<br/>main into release| REL[Push to release]
  REL --> CIR[GitHub Actions<br/>verify.sh]
  CIR -->|images release-sha| REG
  CIR -->|digests| GIT[Branch deployed/prod]
  subgraph dev [Mac: cluster northgate-dev]
    ARGOD[Argo CD] --> APPD[Nginx, backend, PostgreSQL, Keycloak]
  end
  subgraph prod [Mac: cluster northgate-prod]
    ARGO[Argo CD] --> APP[Nginx, backend, PostgreSQL, Keycloak]
  end
  ARGOD -.->|reads| DEVGIT
  ARGO -.->|reads| GIT
  APPD -.->|pulls| REG
  APP -.->|pulls| REG
```

| Branch | Who writes | What it says |
|---|---|---|
| `main` | Pull requests | What is finished |
| `release` | Only merges of `main`, approved by a person, after the check `release` (E23) | What may run in production |
| `deployed/dev`, `deployed/prod` | CI, and a person for a rollback | What runs: `extras/deploy/` of one commit, as the folder `deploy/`, with the digests of its images |

CI runs all checks for `main` and for `release` (E05), and publishes from each one the images that it tested there (E08). Nothing is built from `deployed/*`. How a release works is in E28, how the cluster follows and a rollback in E09, each with every case that was thought of.

Agents work only in the cluster `northgate`, never in `northgate-dev` or `northgate-prod`, and never push. A person creates the repository and confirms the first run.

The backend can also run on Azure while the page stays on the local machine ([ADR-009](adr/009-container-apps.md)):

```mermaid
flowchart LR
  B[Browser] --> N[Nginx on the Mac<br/>Angular, /api]
  subgraph azure [Azure, created by Terraform]
    C[Container Apps<br/>backend] --> P[(PostgreSQL<br/>private network)]
    C -.->|its own identity| V[Key Vault]
    C -.->|JSON logs| L[Log Analytics]
  end
  N -->|HTTPS, only allowed addresses| C
  R[ghcr.io<br/>public image of CI] -.->|image| C
  E[Microsoft Entra ID] -.->|login| B
```

The database user and the tables must exist before the backend starts, so a person creates it in three steps: what the migrations need, the migrations, the backend. The budget counts both resource groups, ours and the one where Azure puts the load balancer and its address (E20). The image is the one of CI, so a person first checks that it can be read without a login (E13). A folder of its own, `extras/infra/page/`, starts the local page with the login of Entra ID, so `./run.sh` does not change (E13).

AKS is another temporary environment ([ADR-008](adr/008-aks-terraform.md)). Terraform in `extras/infra/aks/` creates only the cluster, and Argo CD what
runs in it. They never manage the same thing. Since E35 only the backend of production is prepared for it, in `extras/deploy/aks/overlays/`, with an Argo CD on the Mac (below). The complete application inside AKS, with an overlay of its own, is E11, which is not built. A person creates and deletes it with the commands of `extras/infra/aks/README.md` (E10). Both Azure environments keep their state in the group `northgate-state`, so it is deleted only when both are gone.

From E34 development can also run in two halves ([ADR-007](adr/007-gitops.md), "Development with its backend on AKS"). An Argo CD on the Mac follows `deployed/dev` and gives the page to a local cluster and the backend to AKS. Two pods in the local cluster carry `/api/` to the API of Kubernetes on AKS, so there is no public entry and no CORS. Everything is in `extras/deploy/aks/`, and the two local environments do not know it. It is tested without AKS. It ran there for the first time on 2026-12-28 (S53, "What ran on AKS"):

```mermaid
flowchart LR
  DEVGIT[Branch deployed/dev] -.->|reads| ARGO
  B[Browser] --> G
  subgraph mac [Mac: cluster northgate-aks-dev]
    ARGO[Argo CD]
    G[Gateway] --> W[Nginx: page]
    G -->|/api| T[Tunnel, two pods]
  end
  subgraph aks [AKS: namespace northgate-dev]
    K[API of Kubernetes] --> A[Backend] --> P[(PostgreSQL)]
  end
  ARGO -->|token, 24 hours| K
  T -->|token, 24 hours| K
  E[Microsoft Entra ID] -.->|login| B
```

**From E35 it is production, and no longer development, that runs in these two halves.** In the picture above, `deployed/dev` becomes `deployed/prod`, `northgate-aks-dev` becomes `northgate-aks-prod`, and `northgate-dev` becomes `northgate-prod`. The API has two instances there. The local production stays possible, with its own data.

## Accepted limits and risks

| Limit | Why it is acceptable |
|---|---|
| From E18 a copy uses about 1 GB in place of 600 MB, and `./verify.sh` has up to 3 at once, 2,950 MiB. So with 8 GB for Docker only one story is verified at a time. When Keycloak restarts, everybody logs in again | It keeps no data and needs no other database (E18) |
| From E18 only the address `http://localhost:<port>` works, not `127.0.0.1` | Tokens name their address. `./run.sh` prints the right one |
| From E18 anybody who reaches the port can block the login of an agent with wrong passwords, for 1 minute and up to 15 if they go on | It is the price of the protection against guessed passwords. Open sessions go on, and it ends by itself (E18) |
| From E19 the page does not check the signature of the ID token, whose name it shows | It comes from the token address of our own server in a direct request, as OpenID Connect allows. The API checks the access token (E04) |
| From E19, after `Log out` another tab that was already open goes on until its next renewal, at most 5 minutes | Then it says that the session has ended. The API accepts the access token that long in any case, and 1 minute more (A29). A message between the tabs could end it at once |
| From E19 `Log out` cannot end the session while Keycloak is stopped or frozen, or without a network. A frozen one can still know the session when it answers again, for up to 30 minutes without use, and a new visit then asks for no password | Nobody can end a session in a server that does not answer. The page shows no data any more, says that it did not work, and has `Log out again` |
| From E19, when only one tab can no longer renew its token, it says that the session has ended, but `Log in again` there can open the page without a password | The session lives in Keycloak, and the page cannot know it. It ends after 30 minutes without use |
| From E19, if the application is opened in another tab while Keycloak asks `Do you want to log out?`, `Logout` there says `Logout failed` and the session goes on. A reload before the login page appears opens the application again while the session lives | Both can be seen: the first has a link back, the second the name and `Log out` in the header |
| From E19 the cookies of Keycloak have no `Secure` at `http://localhost` | Safari does not keep them otherwise, and there is no network to protect. At any other address the mark stays |
| When a change of a policy may not have been saved, the question opens again with the error. After it is closed, the same error on the page can be above the window (S28) | The agent has just read it in the question, and the page must stay at its place (S23) |
| With Entra ID, after `Log out` or without the role, a token that was copied works up to 91 minutes and not 6. A tab that was already open can renew its token for up to 24 hours | Only a policy of the tenant makes a token shorter. It is a demonstration with invented data, open to a few addresses. In production it is the first thing to decide (E13) |
| With Entra ID, the address that somebody opens goes to Microsoft with the login, also the text of a search, which can be the name of a business | Only invented data is used, and the database is in Azure too. Before real data: keep the address in the browser and send a random value (E13) |
| Nothing can run in Azure until CI has published an image that has E13. The images can be read without a login since 2026-12-27, but no published one has been started yet | Azure reads them without a password. A token of a person or a registry in Azure would avoid the wait, and neither is used (E13) |
| A scheduled endorsement cannot be undone. Until its date it blocks every change dated before it, and only a cancellation is possible | An assumption about the order of changes (A9), not a requirement. The amounts stay right. S12 has the design |
| Endorsements above the review thresholds are not reviewed | R07 covers quotes. Declared in the README |
| Nobody proved the author of rows from before E04 | They keep the configured agent, and any agent who logs in can review such a quote (A28) |
| Criteria that need another date, such as an expired quote, are tested through the API and in component tests, not in the browser | `testing.md` asks for the browser. A way to change the date of the running application would be a bigger risk |
| After a database restart, for up to about 10 s one API instance can answer 503 while the other already works | Each one finds the database again by itself, and nothing is lost (E16) |
| After a start, a release or a change of the keys of Keycloak, an API instance can answer 503 for up to about 3 s although Keycloak is healthy. Until E33 this needs a Keycloak that takes more than 1 s, and several requests at once. From E33, one that takes more than 2 s to begin its answer or 3 s to end it | Nothing is lost, and the next request reads the keys again. A longer limit would break the 5 s of E04_AC8 (E29, E33) |
| `./run.sh` can fail once, or answer 503 for some seconds, when both API containers were stopped and a person started only one again by hand. With a paused API it exits 1 with the message of Docker | Rare, and nothing is lost. The next run works, for a paused API after `docker unpause` (S14) |
| With Colima, Ryuk (the cleanup container of Testcontainers) or a container of `NginxErrorsTest` can get a port that a Mac program has, and the checks fail | Rare and loud, never a false pass. Testcontainers offers no retry for Ryuk (E17) |
| Without an account Docker Hub gives 100 downloads in 6 hours to one internet address. Many people behind one address can use them up | `./run.sh` needs 5 the first time. GitHub says that its machines have no limit there. `docker login` with a free account gives 200 (E30) |
| On Linux, `terraform init` of `extras/infra/check.sh` adds one network interface beside the browser tests on a new machine, and a page that is loading at that moment can stay empty | Once in a run, and never when one test runs at a time. If it is seen, the Terraform tests go behind the ones of the pages (E30) |
| If a script of the page does not arrive, for example because the network changes while it loads, the page stays empty and says nothing | A reload corrects it and nothing is lost, because nobody has typed anything yet. A text inside `<app-root>` in `index.html` that says to reload would end it, but people would see it for a moment at each start |
| If the terminal is closed while `./verify.sh` tests the pages or removes its copy, the containers of the copy stay. With `NORTHGATE_IMAGES` a folder `unfinished.XXXXXX` with images can stay there too, and no later run deletes it (E08) | The next `./verify.sh` removes the containers. Only CI sets that variable, and it has no terminal. A person deletes the folder by hand |
| If Docker hangs while `./verify.sh` removes its copy, Ctrl-C does nothing. Until E31 no text says so (E08) | Ctrl-\ ends it. In exchange, an ordinary Ctrl-C leaves no container |
| Leftover volumes when a checkout is deleted without `./run.sh reset` | They only use disk. Deleting them without asking could lose data |
| Two Docker machines on one Mac use the same range of random ports, 32768 to 60999. If both give the same port, a Java test can reach the container of another story | Not seen yet. The slot keeps the fixed ports apart. It ends if one machine gets another range (`net.ipv4.ip_local_port_range`), which a person decides |
| In a cluster, a request whose first line or `Host` Nginx cannot read, or with a header that is too long before `Host`, gets HTML and not the error format | No browser sends one (E06) |
| If `kind` itself is killed, or Docker or the machine stops, in the seconds in which `create` makes the node of a cluster, the next `create` does not finish it | `create` never deletes a node, so that it can never delete data. There was no data yet, and its last line says `delete`, then `create` (E06) |
| Ctrl-C during `create` or `delete` of a cluster ends the command only when the node is made or removed, 8 to 13 s here | A node that is cut in half needed a rule for each case (E06) |
| If a rollback happens while a run of `release` is not finished, that run puts its version in production when it ends | The first step of a rollback is to cancel it. `deployed/prod` shows it (E09, E28) |
| If a release never ran in the cluster, the next one brings the migrations of both while the API of two releases before still answers. One that removes something can give errors until the new API is ready | A migration that removes something waits until a version that no longer needs it has run in production. `git log origin/deployed/prod` shows it (E28) |
| The images of production are built again from `release`, so those same ones never ran in development | They pass all checks in `release`, and their code ran in development. Decided by the person who delivers (ADR-007) |
| Development and production are both at `localhost`, so a login in one ends the one in the other | Browsers keep one set of cookies for all ports. No data is lost and nobody gets a wrong name. A private window separates them (E22) |
| From E34 a merge reaches AKS by itself for at most 24 hours after each `aks.sh create`, and only while the Mac is awake | AKS gives no longer token to an account of the cluster. What runs goes on, and `create` renews it. A token without an end would be worse (E34) |
| From E34 the page of development with AKS follows a rollback up to about 5 minutes after its backend | It first waits to the end for the version that failed. Each page works with the next API (E34) |
| From E34 no machine tests in a cluster that the two halves with AKS work | A test with a cluster would be a condition for publishing the local environments too. A person runs the rehearsal before each use (E34) |
| From E34 who has the token of Argo CD for AKS has the database of that development | It lives 24 hours and is only on the Mac, and the data is invented (E34) |
| From E35 production on AKS starts empty, and its data ends when AKS is deleted | AKS costs money each day and is only for a demonstration, with invented data. The local production keeps its own data (E35) |
| From E35 a release and a rollback change the local production and the one on AKS | Both follow `deployed/prod`. Either one can be stopped (E35) |
| The check of a release proves that CI gave the version to development, not that somebody looked at it or that it worked | GitHub cannot see the Mac. The person who merges looks (E23) |
| `extras/deploy/environment.sh delete prod` deletes the data of production without a question | It is a demo with invented data. The version comes back from Git, the data does not (E23) |
| After a version that failed, Argo CD corrects no manual change in the cluster until another version arrives or `create` is repeated | The old version goes on, and a rollback or `create` ends it (E09) |
| The repository is public, so a stranger can open a pull request that changes its own checks, and perhaps cancel a run of `main` or `release` | Its run gets no secret and no right to write, and a stranger cannot merge. A cancelled run publishes and deploys nothing and can be repeated. GitHub can ask for an approval before each run of a stranger (E08, E28) |
| Whoever may write in the repository can write in `deployed/prod` | One person can. The history shows it (ADR-007) |
| Nobody runs the tests with a cluster in CI until E28 | `./verify.sh` shows them as skipped. The harness runs them for each story that changes `extras/deploy/`. From E28 on the job `verify-cluster` runs them beside `verify`, because both together do not fit in 120 minutes |
| With a wide font of the system, such as DejaVu Sans on Linux, a premium such as €2,000,000.00 breaks into two lines on a phone, and part of the state of a version is outside the table until it is scrolled | Nothing is lost. Phones have narrower fonts: Roboto and San Francisco are fine. An own font would end it, for about 100 kB more (E05) |
| Nginx holds about 4,000 connections at once. With 4,000 new ones it drops about 1 in 10, without an answer. 2,000 were all answered (S14) | A browser opens about 6. The limit of requests does not count connections. A limit per address would also affect an office behind one address |
| With Colima, all copies together share about 1,000 connections, and more are dropped | Only tests open so many. S14 makes them use 50 |
| Agents behind one internet address share the limit of 50 requests per second | Enough for normal use of one office. After E04 the limit can be per agent |
| While one policy is stuck, saves of other policies on the same API instance may get `SERVICE_UNAVAILABLE` for a few seconds. So may the preview of a change, which saves nothing (S38_AC1) | Reads keep working, nothing is lost, and the same request can be sent again. A queue per policy would be more complex |
| A frozen API instance costs one request in about 10 s up to 10 s. A `GET` then goes to the other instance, a `POST` gets 503 | Nginx cannot know that it is frozen without asking. A `POST` is never sent twice (S13) |
| The total of a list and its rows are read one after the other. If something changes in between, they can differ by that change (E25) | Each row is right, no amount is involved, and the next load corrects it |
| Search with `%text%` uses a trigram index, and pages use `OFFSET` | Fine for thousands of policies. Change to keyset pages if deep pages get slow |
