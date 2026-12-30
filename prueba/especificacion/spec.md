# Specification

Agents quote, issue, endorse and cancel policies in one web application. The API calculates all amounts.

[`ENUNCIADO.md`](../ENUNCIADO.md) wins over this file. Design: [`hld.md`](hld.md). Payloads: [`openapi.yaml`](openapi.yaml).

## Scope

- **In:** quote, review, issue, endorse, cancel, history, search, preview. One agent role.
- **Out:** payments, invoices, documents, email, customer access, renewal, changing name, type or dates, undoing a cancellation.

## Rating

1. Annual premium = insured value / 1,000 x rate.
2. Insured value **above** 500,000: add 10%.
3. Never lower than 150.00.

| Business type | Rate per 1,000 |
|---|---:|
| `OFFICE` | 1.20 |
| `RETAIL_SHOP` | 2.10 |
| `RESTAURANT` | 3.40 |
| `WORKSHOP` | 4.50 |

- Insured value: 10,000 to 2,000,000, both included. Amounts: euros, two decimals.
- A term ends the day before the same date one year later. Proportional amounts: A1-A4.

### Reference amounts

| Case | Result |
|---|---:|
| Office, 10,000 (minimum) | 150.00 |
| Retail, 300,000 | 630.00 |
| Retail, 500,000 | 1,050.00 |
| Retail, 500,000.01 (loading) | 1,155.00 |
| Retail, 600,000 | 1,386.00 |
| Workshop, 2,000,000 | 9,900.00 |
| Restaurant, 500,007 (not 1,870.02) | 1,870.03 |
| Workshop, 100,010 (not 450.04) | 450.05 |
| Retail, 300,000 to 600,000, 182 of 365 days left | +376.96 |
| Then cancel, 100 of 365 days left | -379.73 |
| Restaurant, 300,000 to 500,004 (1,020.00 to 1,870.01), 364 of 365 days left (not 847.69) | +847.68 |
| Term starting 2027-03-01 | 366 days |

"Not" amounts come from wrong rounding (A1, A3).

## Acceptance criteria

A rejection returns the code (status in [Errors](#errors)), stores nothing and shows a message. "182 left": 182 of 365 days left.

### R01 Quote

- **R01_AC1** Retail, 300,000, starting today: `201`, premium `630.00`, last valid day today + 30. Both shown.
- **R01_AC2** Exact: 150.00, 1,050.00, 1,155.00 and 9,900.00.
- **R01_AC3** 10,000 and 2,000,000: accepted. 9,999.99 and 2,000,000.01: `INSURED_VALUE_OUT_OF_RANGE`.
- **R01_AC4** Start today or today + 60: accepted. Yesterday or today + 61: `START_DATE_OUT_OF_RANGE`.
- **R01_AC5** Name blank or over 200 characters, unknown type, over two decimals: `VALIDATION_FAILED`, one entry per field, shown beside it.
- **R01_AC6** A quote's URL shows data and status: `EXPIRED` after the last valid day, else `START_DATE_PASSED` after the start date. Unknown ID: `QUOTE_NOT_FOUND`.
- **R01_AC7** Types and limits come from `GET /api/v1/reference-data`, the only cacheable response (`max-age=300`). Others: `no-store`.

### R02 Issue

- **R02_AC1** `201`, a number like `NC-000123`, the quote's premium, version 1, one `ISSUE` movement of that amount, dated on the term start, naming the quote.
- **R02_AC2** Last valid day: issued. One day later: `QUOTE_EXPIRED`.
- **R02_AC3** Issuing again: `QUOTE_ALREADY_ISSUED`. Two simultaneous requests with different keys: one policy.
- **R02_AC4** Same `Idempotency-Key` and body, also simultaneous: same policy, `Idempotency-Replayed: true`. Other body: `IDEMPOTENCY_KEY_REUSED`. No key: `IDEMPOTENCY_KEY_REQUIRED`.
- **R02_AC5** Start date before today: `QUOTE_START_DATE_PASSED`.
- **R02_AC6** 2027-03-01 to 2028-02-29 has 366 days. 2027-01-01 to 2027-12-31 has 365.
- **R02_AC7** After a rate change, a policy from an older quote keeps its premium and rates.

### R03 Endorsement

- **R03_AC1** Retail, 300,000 to 600,000, 182 left: version 2, annual premium `1386.00`, `ENDORSEMENT` movement `376.96`.
- **R03_AC2** 600,000 to 300,000, 182 left: `-376.96`. Office, 10,000 to 20,000: `0.00`. Restaurant, 300,000 to 500,004, 364 left: `847.68`.
- **R03_AC3** From today, or the term start if later, to the last day of the term. Outside: `EFFECTIVE_DATE_OUT_OF_RANGE`.
- **R03_AC4** Outdated `If-Match`: `POLICY_CHANGED`, the page offers to reload. Missing: `IF_MATCH_REQUIRED`. Two simultaneous endorsements of one version: one is stored.
- **R03_AC5** Date before a scheduled endorsement: that one is taken back first, with its opposite amount, and the question names it. 300,000 to 600,000 from 182 left (`376.96`), then to 600,000 from 200 left: movements `-376.96` and `414.25`.
- **R03_AC6** Insured value of that date: only takes back the later endorsements. Without later ones: `INSURED_VALUE_UNCHANGED`. Outside the limits: `INSURED_VALUE_OUT_OF_RANGE`.
- **R03_AC7** Reason blank or over 500 characters: `VALIDATION_FAILED` on `reason`.
- **R03_AC8** Same key again: adds nothing, returns the policy. Expired policy: `POLICY_EXPIRED`.

### R04 Cancellation

- **R04_AC1** After R03_AC1, 100 left: `CANCELLATION` movement `-379.73`, status `CANCELLED`.
- **R04_AC2** A 630.00 policy: `-630.00` on its term start, `-1.73` on the last of 365 days.
- **R04_AC3** Dates as in R03_AC3.
- **R04_AC4** Changing a cancelled policy: `POLICY_CANCELLED`. The page offers neither.
- **R04_AC5** Future date: `CANCELLED` at once, the page shows the date, the premium stays in force until the day before.
- **R04_AC6** Reason, `If-Match`, `Idempotency-Key` and expired policy: as in R03_AC4, R03_AC7, R03_AC8.
- **R04_AC7** Retail, 300,000, endorsed to 600,000 from 182 left, cancelled with 200 left: adds `ENDORSEMENT` `-376.96` and `CANCELLATION` `-345.21`. Total `284.79`. Existing movements stay.
- **R04_AC8** The same, also endorsed back to 300,000 from 100 left (`-207.12`): reversals `207.12`, then `-376.96`, refund `-345.21`, total `284.79`. One dated on the cancellation date is not reversed: its premium is refunded.
- **R04_AC9** Before confirming, the page names the endorsements to reverse. A reversal has the date of its endorsement and names it and the cancellation reason. All or nothing is stored.
- **R04_AC10** Simultaneous endorsement and cancellation: one is stored, the other gets `POLICY_CHANGED`.

### R05 History

- **R05_AC1** After R04_AC1: 2 versions and 3 movements in order, `630.00`, `376.96`, `-379.73`, each with type, effective date and amount.
- **R05_AC2** In force: the version valid today. Future versions are apart with their date, reversed ones marked. One starting on the cancellation date is not in force.
- **R05_AC3** No premium in force before the term, after it, or from the cancellation date. The page says which.
- **R05_AC4** Unknown policy: `POLICY_NOT_FOUND`, with a way back to search.

### R06 Search

- **R06_AC1** Finds part of a business name or policy number, ignoring case.
- **R06_AC2** Filters `ACTIVE`, `CANCELLED`, `EXPIRED`. Last day of the term: active. Next day: expired, unless cancelled.
- **R06_AC3** 45 results, size 20: pages of 20, 20 and 5, total 45, newest first, none repeated or missing. Size over 100: `VALIDATION_FAILED`.
- **R06_AC4** `%`, `_` and `\` are searched literally.
- **R06_AC5** Text, status and page stay in the URL after a reload. An older answer never replaces a newer one.
- **R06_AC6** Loading, no results and error look different.

### R07 Review of quotes

- **R07_AC1** Review: any type at 1,000,000.01, Restaurant or Workshop at 500,000.01. None: Office at 1,000,000, Restaurant or Workshop at 500,000. Workshop at 1,500,000 has both reasons.
- **R07_AC2** The quote page shows every reason with its threshold.
- **R07_AC3** Issuing before the review: `QUOTE_REVIEW_PENDING`. Rejected: `QUOTE_REJECTED`. Approved: issued.
- **R07_AC4** Another agent approves or rejects. Reviewer, time and comment are shown. Creator: `REVIEWER_IS_CREATOR`.
- **R07_AC5** Blank comment: `VALIDATION_FAILED`. Second review: `QUOTE_ALREADY_REVIEWED`. None needed: `REVIEW_NOT_REQUIRED`. Start date passed: `QUOTE_START_DATE_PASSED`.
- **R07_AC6** Approval keeps the last valid day. Reviewing an expired quote: `QUOTE_EXPIRED`.
- **R07_AC7** New thresholds: new quotes only. A missing, negative or non-numeric one stops the start of the API.
- **R07_AC8** Quotes can be filtered by status.
- **R07_AC9** Simultaneous approval and rejection: one is stored, the other gets `QUOTE_ALREADY_REVIEWED`.

### NFR1 Traceability

- **NFR1_AC1** Every movement stores and shows its author, UTC time and reason.
- **NFR1_AC2** PostgreSQL rejects `UPDATE`, `DELETE` and `TRUNCATE` on movements, also from the application's user.
- **NFR1_AC3** The author comes only from the verified access token.

### NFR2 Errors

- **NFR2_AC1** Business rule: `application/problem+json` with `status`, `code`, `detail`, `correlationId`, `params`.
- **NFR2_AC2** Validation: `400`, `VALIDATION_FAILED`, one `errors` entry (`field`, `code`, `message`) per field.
- **NFR2_AC3** Same format: `NOT_FOUND` (path), `METHOD_NOT_ALLOWED`, `MALFORMED_REQUEST` (JSON).
- **NFR2_AC4** Unexpected failure: `500`, `INTERNAL_ERROR`, no internal detail. The log has the cause and the correlation ID.
- **NFR2_AC5** Every `/api` response has `X-Correlation-Id`, equal to `correlationId` in an error.
- **NFR2_AC6** No API instance running: `503`, `SERVICE_UNAVAILABLE`, same format.
- **NFR2_AC7** A message for every code. Unknown code: a general one with the correlation ID. Announced to screen readers.

## Review rule (R07)

A quote needs review if **either** is true:

- `HIGH_VALUE`: insured value above 1,000,000. One mistake costs the most.
- `HIGH_RISK_BUSINESS`: Restaurant or Workshop above 500,000. Highest expected damage.

**To change it**, then restart:

- Edit `northgate.review` in `config/review.yaml`, or run `NORTHGATE_REVIEW_HIGHVALUETHRESHOLD=750000 ./run.sh`.
- Threshold 0: review every quote of the condition. 2,000,000 or more: none.
- A new condition is a new specification class.

**Known gap:** an endorsement can pass the thresholds without review (S30, not built).

## Interface contract

All paths start with `/api/v1`.

- `GET /health`: API and database available. `/reference-data`: types, rates, limits. `/agent`: who is working.
- `POST /quotes`, `GET /quotes`, `/quotes/{id}`: create, list, open.
- `POST /quotes/{id}/review`: approve or reject.
- `POST /policies`, `GET /policies`, `/policies/{id}`: issue, search, open with history.
- `POST /policies/{id}/endorsements`, `/policies/{id}/cancellation`: change the insured value, cancel. With `/preview`: amounts, without saving.
- Amounts: strings. Dates: `YYYY-MM-DD`. Instants: UTC.
- `Idempotency-Key` (UUID) to issue, endorse, cancel. `If-Match` to endorse, cancel, preview.

### Errors

| Status | Codes |
|---|---|
| 400 | `VALIDATION_FAILED`, `MALFORMED_REQUEST`, `IDEMPOTENCY_KEY_REQUIRED` |
| 401, 403 | `UNAUTHENTICATED`, `FORBIDDEN` |
| 404 | `NOT_FOUND`, `QUOTE_NOT_FOUND`, `POLICY_NOT_FOUND` |
| 405, 415 | `METHOD_NOT_ALLOWED`, `UNSUPPORTED_MEDIA_TYPE` |
| 409 | `QUOTE_ALREADY_ISSUED`, `QUOTE_ALREADY_REVIEWED`, `CONCURRENT_CHANGE` |
| 412, 428 | `POLICY_CHANGED`, `IF_MATCH_REQUIRED` |
| 422 | `INSURED_VALUE_OUT_OF_RANGE`, `START_DATE_OUT_OF_RANGE`, `QUOTE_EXPIRED`, `QUOTE_START_DATE_PASSED`, `QUOTE_REVIEW_PENDING`, `QUOTE_REJECTED`, `REVIEW_NOT_REQUIRED`, `REVIEWER_IS_CREATOR`, `POLICY_CANCELLED`, `POLICY_EXPIRED`, `EFFECTIVE_DATE_OUT_OF_RANGE`, `INSURED_VALUE_UNCHANGED`, `IDEMPOTENCY_KEY_REUSED` |
| 429, 500, 503 | `RATE_LIMITED`, `INTERNAL_ERROR`, `SERVICE_UNAVAILABLE` |

First error returned: login, format, not found, repeated key (before not found when issuing), `If-Match`, state, dates, insured value.

- **Quote:** issued, rejected, expired, start date passed, waiting for review.
- **Review:** issued, already reviewed, not required, expired, start date passed, own quote.
- **Policy:** cancelled, expired, `EFFECTIVE_DATE_OUT_OF_RANGE`, `INSURED_VALUE_UNCHANGED`, `INSURED_VALUE_OUT_OF_RANGE`.
- **Invalid UUID:** `VALIDATION_FAILED`.

## Assumptions

Not in the requirements. Brackets: where to change.

**High impact:** amounts, or what an agent can do

- **A1** `HALF_UP`, once per calculation: annual premium, then each proportional amount (`Money`, `Term`).
- **A2** Real days, 365 or 366, both ends included. The effective date counts as remaining (`Term`).
- **A3** Endorsement = (new annual - annual in force) x days remaining / days in term, from rounded premiums (`Policy.endorse`).
- **A4** Refund = rounded annual in force on the effective date x days remaining / days in term. No fee or minimum (`Policy.cancel`).
- **A7** A quote whose start date passed cannot be issued (`Quote.convert`).
- **A9** An endorsement or a cancellation replaces what was planned after its date: later endorsements are first reversed with opposite `ENDORSEMENT` movements (`Policy.endorse`, `Policy.cancel`).
- **A10** A cancellation is final and blocks changes at once (`Policy.cancel`).
- **A17** The review rule, and a reviewer who is not the creator (`config/review.yaml`).
- **A19** The agent is the one of the verified token ([ADR-003](adr/003-oauth.md)).
- **A22** A new rate applies to new quotes and later endorsements (`Policy.endorse`).
- **A24** A review is final. After a rejection, create a new quote (`Quote.review`).
- **A25** Approval does not extend a quote. No review if expired or start date passed (`Quote.review`).

**Medium impact**

- **A6** A quote is valid until creation + 30 days (`config/quoting.yaml`).
- **A8** A policy is active before its term. Changes take effect from the start (`Policy`).
- **A13** Premium in force = annual premium of the version valid today (`Policy.versionInForceOn`).
- **A14** "Today" is the date in `Europe/Madrid` (`northgate.time-zone`).
- **A18** A movement is dated on its effective date, not its recording time (`Policy`).
- **A26** Existing quotes keep their decision and thresholds (`Quote`).
- **A27** The application deletes no policy, quote or movement. A customer's name is removed by hand ([HLD](hld.md#data-protection)).
- **A28** Rows from before the login have an unproved agent name: their creator could review such a quote, up to 30 days (`Quote.review`).
- **A29** Login again after 30 minutes without use, 10 hours, or a Keycloak restart. A copied token works up to 6 minutes after a logout (`northgate-realm.json`).

**Low impact**

- **A5** A term from 29 February ends on 27 February (`Term.startingOn`).
- **A11** The insured value of that date is rejected, unless it takes back a later endorsement. Same premium: 0.00 (`Policy.endorse`).
- **A12** Expired is calculated, never stored (`PolicyStatus`).
- **A15** Reasons and comments: required, 1 to 500 characters after trimming, no control characters except line breaks and tabs.
- **A16** Insured value has up to two decimals, with a point. Only the page accepts `600,000.00`.
- **A20** Search ignores case and outer spaces, not accents. Blank text finds all.
- **A21** Business name: 1 to 200 characters after trimming, no control characters. Invisible-only text and broken characters are refused, also in A15.
- **A23** Quotes can be listed.

## Priorities

1. **Must:** R01-R07, NFR1, NFR2, README, one start command.
2. **Should:** OAuth 2.0, CI, demo data, clear folders and errors, security headers.
3. **Could:** sorted lists, warnings when two agents change one policy, one log file. Not part of the assessment: published images, Kubernetes, Argo CD, AKS and Terraform, in the branch `extras`.

### What stays out

Not in this delivery. No requirement needs these. Closest: S30 (R07).

- **S30** A large endorsement needs no second person. Needs: table, endpoints, page.
- **S32** Quotes have no number or search. Policy search needs the words in order. Needs: a numbered column, a new search.
- **S38** A preview can wait 2 seconds and get `503` while five saves wait for a lock (S38_AC1). Nothing is lost. The rest: names, structure.
- **S33** `Log out` fails, and says so, if another tab opens the application during it. Needs: a Keycloak trial, maybe impossible.
- **S34** A reload or closed tab just after `Log out` can leave the session open, up to 30 minutes without use. Needs: a browser mark.
- **S35** After `Your session has ended`, `Log in again` can open the application without a password. Needs: a complete logout.
- **E07** No vulnerability check, no metrics. Needs: a scanner in CI.
- **S10** No promised response time. Needs: load test summary.
- **S27** Some code is repeated, mostly in tests.
