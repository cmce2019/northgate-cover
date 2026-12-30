# Specification

- Agents quote, issue, endorse and cancel policies in one web application. The API calculates every amount.
- R01-R07, NFR1 and NFR2 are built first. OAuth, CI and demo data follow. Kubernetes and load tests are last.
- What the client did not define is listed under [Assumptions](#assumptions), with its impact and how to change it.

Sources: `../ENUNCIADO.md` wins, then `decisions.md`, then this file. Design: `hld.md`. Contract: `openapi.yaml`.

## Scope

| In | Out |
|---|---|
| Quote, review, issue, endorse, cancel, history, search. The money of a change before confirming it | Payments, invoices, documents, email |
| One agent role | Customer access, several roles |
| Insured value as the only change to a policy | Changing name, type or dates. Renewal. Undoing a cancellation |

## Rating

1. Annual premium = insured value / 1,000 x rate.
2. Insured value **above** 500,000: the result increases by 10%.
3. Never lower than 150.00.

| Business type | API value | Rate per 1,000 |
|---|---|---:|
| Office | `OFFICE` | 1.20 |
| Retail shop | `RETAIL_SHOP` | 2.10 |
| Restaurant | `RESTAURANT` | 3.40 |
| Workshop | `WORKSHOP` | 4.50 |

Insured value is from 10,000 to 2,000,000, both included. Amounts are euros with two decimals. A term starts on the
start date and ends the day before the same calendar date one year later.

### Reference amounts

| Case | Result |
|---|---:|
| Office, 10,000 (minimum applies) | 150.00 |
| Retail, 500,000 (no loading) | 1,050.00 |
| Retail, 500,000.01 (loading) | 1,155.00 |
| Workshop, 2,000,000 | 9,900.00 |
| Retail, 300,000 to 600,000, 182 of 365 days left | +376.96 |
| Then cancel with 100 of 365 days left | -379.73 |
| Term starting 2027-03-01 | 366 days |

Derived with the same rules: Retail 300,000 = 630.00. Retail 600,000 = 1,386.00. Restaurant 500,007 = 1,870.03, which is
1,870.02 if the loading is applied to a rounded amount. Workshop 100,010 = 450.05, which is 450.04 with half-even rounding.

Restaurant, 300,000 to 500,004 with 364 of 365 days left = +847.68, from the annual premiums 1,020.00 and 1,870.01. It would be
847.69 with annual premiums that are not rounded.

## Acceptance criteria

"Rejected with X" means the API returns error code X with the status in [Errors](#errors), nothing is stored, and the page
shows the message of that code. "Today" is the business date in `Europe/Madrid`.

### R01 Quote

| ID | Criterion |
|---|---|
| R01_AC1 | Retail, 300,000, starting today: `201`, annual premium `630.00`, last valid day = today + 30 days. The page shows both |
| R01_AC2 | The four annual reference amounts are returned exactly |
| R01_AC3 | 10,000 and 2,000,000 are accepted. 9,999.99 and 2,000,000.01 are rejected with `INSURED_VALUE_OUT_OF_RANGE` |
| R01_AC4 | Start today and today + 60 are accepted. Yesterday and today + 61 are rejected with `START_DATE_OUT_OF_RANGE` |
| R01_AC5 | Blank name, name over 200 characters, unknown type or more than two decimals: `VALIDATION_FAILED` with one entry per wrong field, shown next to it |
| R01_AC6 | A quote opened by its URL shows its data and status. After its last valid day the status is `EXPIRED`, and from S31 `START_DATE_PASSED` after its start date if it has not expired. An unknown ID gives `QUOTE_NOT_FOUND` |
| R01_AC7 | Business types and limits in the form come from `GET /api/v1/reference-data`, the only response that may be cached (`max-age=300`). All others send `no-store` |

### R02 Issue

| ID | Criterion |
|---|---|
| R02_AC1 | Issuing a valid quote gives `201`, a number like `NC-000123`, the premium of the quote, version 1, and one `ISSUE` movement of that amount dated on the term start, whose reason names the quote |
| R02_AC2 | Issuing works on the last valid day. One day later it is rejected with `QUOTE_EXPIRED` |
| R02_AC3 | Issuing again is rejected with `QUOTE_ALREADY_ISSUED`. Two simultaneous requests with different keys create exactly one policy |
| R02_AC4 | The same `Idempotency-Key` and body returns the same policy with `Idempotency-Replayed: true`, also when both arrive together. The same key with another body: `IDEMPOTENCY_KEY_REUSED`. No key: `IDEMPOTENCY_KEY_REQUIRED` |
| R02_AC5 | A quote whose start date is before today is rejected with `QUOTE_START_DATE_PASSED` |
| R02_AC6 | Start 2027-03-01 ends 2028-02-29 and has 366 days. Start 2027-01-01 ends 2027-12-31 and has 365 |
| R02_AC7 | After a change of the configured rates, a policy issued from an older quote keeps the premium and rates of the quote |

### R03 Endorsement

| ID | Criterion |
|---|---|
| R03_AC1 | Retail, 300,000 to 600,000 with 182 of 365 days left: version 2, new annual premium `1386.00`, `ENDORSEMENT` movement `376.96` |
| R03_AC2 | 600,000 to 300,000 with 182 of 365 days left: movement `-376.96`. Office, 10,000 to 20,000: movement `0.00`. Restaurant, 300,000 to 500,004 with 364 of 365 days left: movement `847.68` |
| R03_AC3 | The first possible day (today, or the term start if later) and the last day of the term are accepted. The day before and the day after are rejected with `EFFECTIVE_DATE_OUT_OF_RANGE` |
| R03_AC4 | An outdated `If-Match` is rejected with `POLICY_CHANGED` and the page offers to reload. A missing one: `IF_MATCH_REQUIRED`. Two simultaneous endorsements of one version store exactly one |
| R03_AC5 | A date before the latest change is rejected with `CHANGE_BEFORE_LATEST`. The same day is accepted |
| R03_AC6 | The current insured value is rejected with `INSURED_VALUE_UNCHANGED`. A value outside the limits: `INSURED_VALUE_OUT_OF_RANGE` |
| R03_AC7 | A blank reason, or one over 500 characters, is rejected with `VALIDATION_FAILED` on `reason` |
| R03_AC8 | Repeating the request with the same key adds nothing and returns the policy. An expired policy is rejected with `POLICY_EXPIRED` |

### R04 Cancellation

| ID | Criterion |
|---|---|
| R04_AC1 | The policy of R03_AC1, cancelled with 100 of 365 days left: `CANCELLATION` movement `-379.73`, status `CANCELLED` |
| R04_AC2 | Cancelling a 630.00 policy on its term start gives `-630.00`. On the last of 365 days it gives `-1.73` |
| R04_AC3 | The dates of R03_AC3 apply, with the same error. A cancellation is never rejected with `CHANGE_BEFORE_LATEST` |
| R04_AC4 | Endorsing or cancelling a cancelled policy is rejected with `POLICY_CANCELLED`. The page offers neither action |
| R04_AC5 | With a future effective date the status is `CANCELLED` at once, the page shows the date, and the premium stays in force until the day before it |
| R04_AC6 | Reason, `If-Match` and `Idempotency-Key` behave as in R03_AC4, R03_AC7 and R03_AC8. An expired policy is rejected with `POLICY_EXPIRED` |
| R04_AC7 | Retail, 300,000, with an endorsement to 600,000 scheduled with 182 of 365 days left, cancelled with 200 days left: adds an `ENDORSEMENT` movement `-376.96` and a `CANCELLATION` movement `-345.21`. All movements add up to `284.79`. The two existing movements do not change |
| R04_AC8 | As R04_AC7, with a second endorsement back to 300,000 scheduled with 100 days left (`-207.12`): the reversals are `207.12` and then `-376.96`, the refund is `-345.21`, the total is `284.79`. An endorsement dated on the cancellation date is not reversed: its premium is the one refunded |
| R04_AC9 | Before confirming, the page names the scheduled endorsements that will be reversed. A reversal has the effective date of the endorsement it reverses, and its reason names that endorsement and the cancellation reason. If one part fails, nothing is stored |
| R04_AC10 | An endorsement and a cancellation of the same policy version sent at the same time: exactly one is stored, the other is rejected with `POLICY_CHANGED`, whichever arrives first |

### R05 History

| ID | Criterion |
|---|---|
| R05_AC1 | After R03_AC1 and R04_AC1 the page shows 2 versions and 3 movements in order: issue `630.00`, endorsement `376.96`, cancellation `-379.73`, each with type, effective date and amount |
| R05_AC2 | The premium in force is the one of the version valid today. A version that will come into force later is shown separately with its date. One that starts on the cancellation date never does, so it is shown as not in force. A reversed version is shown as reversed and is never in force |
| R05_AC3 | There is no premium in force before the term starts, after it ends, or from the cancellation date. The page says which |
| R05_AC4 | An unknown policy gives `POLICY_NOT_FOUND` and the page offers a way back to the search |

### R06 Search

| ID | Criterion |
|---|---|
| R06_AC1 | Part of a business name or policy number finds the policy, ignoring case |
| R06_AC2 | `ACTIVE`, `CANCELLED` and `EXPIRED` filter correctly. The last day of the term is active, the next day is expired, and a cancelled policy never becomes expired |
| R06_AC3 | 45 results with size 20 give pages of 20, 20 and 5, and a total of 45. Newest first, with no repeated or missing row. A size over 100 is rejected with `VALIDATION_FAILED` |
| R06_AC4 | `%`, `_` and `\` in the text are searched literally |
| R06_AC5 | Text, status and page stay in the URL and survive a reload. A slow older answer never replaces a newer one |
| R06_AC6 | Loading, no results and error each have their own visible state |

### R07 Review of quotes

| ID | Criterion |
|---|---|
| R07_AC1 | Needs review: any type at 1,000,000.01, Restaurant or Workshop at 500,000.01. Does not: Office at 1,000,000, Restaurant or Workshop at 500,000. Workshop at 1,500,000 has both reasons |
| R07_AC2 | The quote page shows that a review is needed and every reason with its threshold |
| R07_AC3 | Issuing a quote waiting for review is rejected with `QUOTE_REVIEW_PENDING`, a rejected one with `QUOTE_REJECTED`. An approved one is issued |
| R07_AC4 | Another agent approves or rejects with a comment. Reviewer, time and comment are shown. The creator is rejected with `REVIEWER_IS_CREATOR` |
| R07_AC5 | A blank comment: `VALIDATION_FAILED`. A second review: `QUOTE_ALREADY_REVIEWED`. A quote that needs none: `REVIEW_NOT_REQUIRED`. From S31, one whose start date passed: `QUOTE_START_DATE_PASSED` |
| R07_AC6 | Approval does not change the last valid day. Reviewing an expired quote is rejected with `QUOTE_EXPIRED` |
| R07_AC7 | New thresholds apply to new quotes only. The API does not start with a missing, negative or non-numeric threshold |
| R07_AC8 | Agents list quotes filtered by status, so a reviewer finds the ones waiting |
| R07_AC9 | Two agents, neither the creator, approve and reject the same quote at the same time: exactly one decision is stored with its author and comment, the other is rejected with `QUOTE_ALREADY_REVIEWED` |

### NFR1 Traceability

| ID | Criterion |
|---|---|
| NFR1_AC1 | Every movement stores and shows its author, UTC time and reason |
| NFR1_AC2 | PostgreSQL rejects `UPDATE`, `DELETE` and `TRUNCATE` on premium movements, also for the application's user |
| NFR1_AC3 | The author is the verified identity of the access token. No request field or header can change it (level 2, story E04) |

### NFR2 Errors

| ID | Criterion |
|---|---|
| NFR2_AC1 | A business-rule violation returns `application/problem+json` with `status`, `code`, `detail`, `correlationId` and `params` |
| NFR2_AC2 | A validation failure returns `400`, `VALIDATION_FAILED` and one `errors` entry (`field`, `code`, `message`) per wrong field |
| NFR2_AC3 | Unknown path, wrong method and malformed JSON use the same format: `NOT_FOUND`, `METHOD_NOT_ALLOWED`, `MALFORMED_REQUEST` |
| NFR2_AC4 | An unexpected failure returns `500` and `INTERNAL_ERROR` without internal detail. The log holds the cause with the same correlation ID |
| NFR2_AC5 | Every `/api` response has `X-Correlation-Id`, equal to `correlationId` in an error |
| NFR2_AC6 | With no API instance running, `/api` returns `503` and `SERVICE_UNAVAILABLE` in the same format |
| NFR2_AC7 | The page shows a specific message for every code in the contract. An unknown code gives a general message with the correlation ID. Messages are announced to screen readers |

## Review rule (R07)

A quote needs review if **either** condition is true:

| Reason code | Condition | Why |
|---|---|---|
| `HIGH_VALUE` | Insured value above 1,000,000 | One mistake costs the most here |
| `HIGH_RISK_BUSINESS` | Restaurant or Workshop above 500,000 | Highest rates, so the highest expected damage |

Another agent approves or rejects, with a comment. The decision is final: after a rejection the agent creates a new quote.

**To change it:** edit `northgate.review` in `config/review.yaml` of the backend, or set an environment variable for one
environment, for example `NORTHGATE_REVIEW_HIGHVALUETHRESHOLD=750000 ./run.sh`, and restart. Thresholds and business types need no code. A threshold
of 0 sends every quote that the condition covers to review, and one equal to or above the maximum insured value turns the condition off. A new kind of condition is one new
specification class. Existing quotes keep the decision and thresholds they were created with. The three variables are in `stories/S07.md`.

**Known gap:** an endorsement can raise a policy above the thresholds without review, because R07 only covers quotes. S30 would close it. It is not in this delivery.

## Interface contract

`openapi.yaml` has every payload. All paths start with `/api/v1`.

| Method and path | Purpose | Requirement |
|---|---|---|
| `GET /health` | API and database are available | RISK-1 |
| `GET /reference-data` | Business types, rates, limits | R01 |
| `POST /quotes`, `GET /quotes`, `GET /quotes/{id}` | Create, list, open | R01, R07 |
| `POST /quotes/{id}/review` | Approve or reject | R07 |
| `POST /policies` | Issue from a quote | R02 |
| `GET /policies`, `GET /policies/{id}` | Search, open with history | R05, R06 |
| `POST /policies/{id}/endorsements` | Change the insured value | R03 |
| `POST /policies/{id}/cancellation` | Cancel | R04 |
| `POST` to either of these two + `/preview` | The money of that change, without saving it (S23) | R03, R04 |
| `GET /agent` | Who is working, for the header (S22) | RISK-12 |

- Amounts are strings with two decimals. Dates are `YYYY-MM-DD`. Instants are UTC.
- `Idempotency-Key`, a UUID, is required to issue, endorse and cancel. `If-Match` is required to endorse and cancel, also for their previews, which need no key.

### Errors

| Status | Codes |
|---|---|
| 400 | `VALIDATION_FAILED`, `MALFORMED_REQUEST`, `IDEMPOTENCY_KEY_REQUIRED` |
| 401, 403 | `UNAUTHENTICATED`, `FORBIDDEN`. Before every other check. In the contract from E19, sent by the API from E04 |
| 404 | `NOT_FOUND`, `QUOTE_NOT_FOUND`, `POLICY_NOT_FOUND` |
| 405, 415 | `METHOD_NOT_ALLOWED`, `UNSUPPORTED_MEDIA_TYPE` |
| 409 | `QUOTE_ALREADY_ISSUED`, `QUOTE_ALREADY_REVIEWED`, `CONCURRENT_CHANGE` |
| 412, 428 | `POLICY_CHANGED`, `IF_MATCH_REQUIRED` |
| 422 | `INSURED_VALUE_OUT_OF_RANGE`, `START_DATE_OUT_OF_RANGE`, `QUOTE_EXPIRED`, `QUOTE_START_DATE_PASSED`, `QUOTE_REVIEW_PENDING`, `QUOTE_REJECTED`, `REVIEW_NOT_REQUIRED`, `REVIEWER_IS_CREATOR`, `POLICY_CANCELLED`, `POLICY_EXPIRED`, `EFFECTIVE_DATE_OUT_OF_RANGE`, `CHANGE_BEFORE_LATEST`, `INSURED_VALUE_UNCHANGED`, `IDEMPOTENCY_KEY_REUSED` |
| 429, 500, 503 | `RATE_LIMITED`, `INTERNAL_ERROR`, `SERVICE_UNAVAILABLE` |

When several rules fail, the first in this order is returned: format, not found, repeated key, `If-Match`, state of the quote or
policy, dates, insured value. For a quote the state order is issued, rejected, expired, start date passed, waiting for review. For a
policy it is cancelled, expired. Dates: `EFFECTIVE_DATE_OUT_OF_RANGE`, then `CHANGE_BEFORE_LATEST`. Insured value:
`INSURED_VALUE_UNCHANGED`, then `INSURED_VALUE_OUT_OF_RANGE`. So a cancelled policy endorsed to 5,000 gives `POLICY_CANCELLED`, and a new
quote with a wrong start date and a value of 5,000 gives `START_DATE_OUT_OF_RANGE`.

When reviewing, the state order is issued, already reviewed, no review required, expired, start date passed (from S31), and last the reviewer is the creator.

When issuing, a repeated key is checked before the quote is looked for: a used key with an unknown quote gives `IDEMPOTENCY_KEY_REUSED`.

An ID in the path that is not a UUID gives `VALIDATION_FAILED`. A valid one that does not exist gives the not found error.

## Assumptions

None of these is in the requirements. **High** impact means a different answer changes amounts or what an agent can do.

| # | Assumption | Impact | How to change it |
|---|---|---|---|
| A1 | `HALF_UP`. Each amount is rounded once, at the end of its own calculation: first the annual premium, then each proportional amount | High: amounts | `Money`, `Term` |
| A2 | Real days, 365 or 366, both ends included. The effective date counts as remaining | High: amounts | `Term` |
| A3 | Additional or return premium = (new annual - annual in force) x days remaining / days in term. Both annual premiums are the ones shown to the agent, already rounded to two decimals | High: amounts | `Policy.endorse` |
| A4 | Refund = annual in force on the effective date, already rounded, x days remaining / days in term. No fee or retained minimum | High: amounts | `Policy.cancel` |
| A5 | A term starting on 29 February ends on 27 February | Low | `Term.startingOn` |
| A6 | The last valid day of a quote is its creation date + 30 days | Medium | `config/quoting.yaml` |
| A7 | A quote whose start date passed cannot be issued, even if still valid. From S31 it has its own status, `START_DATE_PASSED`, and is not called expired | High: a new quote is needed | `Quote.convert` |
| A8 | An issued policy is active before it starts. Changes cannot take effect before the start | Medium | `Policy` |
| A9 | Endorsements are dated in order: a new one cannot be dated before the latest one that is not reversed. A cancellation can: it first reverses every endorsement dated after it. Undoing a scheduled endorsement is planned (S12) and **not in this delivery**: until its date, or a cancellation, no earlier change is possible. Each reversal is an `ENDORSEMENT` movement of the opposite amount, because the client names only three types of movement | High: amounts, and an earlier endorsement needs a later one to be undone | `Policy.endorse`, `Policy.cancel`. S12 adds the undoing |
| A10 | A cancellation is final and blocks changes at once, even if dated in the future | High | `Policy.cancel` |
| A11 | An endorsement with the insured value of the newest version, also if that one is scheduled, is rejected. One that changes the value but not the premium records 0.00 | Low | `Policy.endorse` |
| A12 | Expired is calculated from the date. A cancelled policy stays cancelled | Low | `PolicyStatus` |
| A13 | The premium in force is the annual premium of the version valid today | Medium | `Policy.versionInForceOn` |
| A14 | "Today" is the date in `Europe/Madrid` | Medium: day limits | `northgate.time-zone` |
| A15 | A reason is required to endorse and cancel, and a comment to approve or reject a quote, 1 to 500 characters after trimming. From S17 a text that nobody can see is blank, as in A21. Line breaks and tabs are allowed, other control characters are not: PostgreSQL cannot store `\u0000`. The reason of an issue is its quote | Low | Contract and domain |
| A16 | Insured value accepts two decimals. It is typed with a point and without thousands separators, and anything else is rejected, never corrected. From S31, spaces before and after it do not count. From S39, the page also accepts `600,000.00` and shows it that way. The API does not | Low | Contract |
| A17 | The review rule above, and a reviewer different from the creator | High: what needs a second person | `config/review.yaml` |
| A18 | A movement is dated on its effective date. The recording time is separate. The issue is dated on the term start | Medium: reports | `Policy` |
| A19 | The agent is the one of the access token, which the API verifies (E04). Before E04 it was one name configured in the API, and those rows stay as they are (A28) | High: who made each change | Stories E18, E19 and E04 |
| A20 | Search ignores case but not accents. Outer spaces of the text do not count, and a blank text finds all | Low | Search query |
| A21 | Business name has 1 to 200 characters after trimming, without control characters, and is copied to the policy. Until S17, a name of only invisible characters is accepted, emoji count twice, and a broken character is stored as `?`. The three also apply to the texts of A15 | Low | Contract |
| A22 | A changed rate applies to new quotes and to later endorsements of existing policies | High: amounts | Rate with the version stored in the policy |
| A23 | Quotes can be listed. Needed so that a reviewer finds them | Low | Remove `GET /quotes` |
| A24 | A review is final and happens once. After a rejection the agent creates a new quote | High: a mistaken rejection cannot be undone | `Quote.review` |
| A25 | Approval does not extend the validity of a quote, and an expired quote cannot be reviewed. Until S31, a quote whose start date passed can be reviewed, but not issued (A7). From S31 it cannot be reviewed either | High: a late review means a new quote | `Quote.review` |
| A26 | New thresholds apply to new quotes only. Existing quotes keep their decision and thresholds | Medium: old quotes can be issued under the old rule | `Quote`, evaluate again in `convert` |
| A27 | Policies, quotes and movements are kept, and nothing in the application deletes them. Removing the name of a customer is a documented manual process, not a feature | Medium: a legal retention period needs a decision of the client | HLD, Data protection |
| A28 | Rows from before the login keep the ID and name of the configured agent, which nobody proved. Any agent who logs in counts as another person, so they can review a quote that `agent-a` created | Medium: for up to 30 days, somebody could approve a quote that they created before | `Quote.review`, or let those quotes expire |
| A29 | An agent logs in again after 30 minutes without use, after 10 hours, and when Keycloak restarts. After a logout, an access token that somebody copied works up to 6 minutes more: its 5 minutes, and 1 because clocks can differ | Medium: daily use | `northgate-realm.json` |
| A30 | Kubernetes is not in the requirements. So a local cluster promises that only `delete` deletes data, and that `delete` always leads back to a clean start. It does not promise that `create` finishes a node that was half-made because `kind` itself was killed or Docker stopped | Low: that cluster has no data yet. `create` fails and says `delete`, then `create` | `create_cluster` in `deploy/cluster.sh`, and the table "What is promised less" of E06 |

## Priorities

| Level | Content | Stories |
|---|---|---|
| 1 Must | R01-R07, NFR1, NFR2, README, one command to start | E01-E03, E12, E15-E17, S01-S08, S13-S16, S18, S20-S26, S28, S49, S52 |
| 2 Should | OAuth 2.0 (E18, E19, E04), folders without the layer twice and one project for the Java tests, the version of the API in one place, errors and amounts that are easy to read, security headers, one pattern for the folders of the page, CI, published images, demo data, the findings of Sonar, local development and production environments with Argo CD, Terraform code for Azure, the backend there, and development with its backend on AKS, tested without AKS | All on `main`. E29 before everything that is still open: the run on GitHub is red without it. Then in this order: E18, E19, E04, S37, S36, S40, S29, S39, S31, S09, S41, S42, S43, S46, S47, E34, S45. Beside them E25, E05, E08, E13, E14, E06, E09, E28, E20, E10, E22, E23. E30, the registry of the base images, as soon as possible, and E31 after E08. E33, a slow Keycloak, before every story that has not started. E09 needs only E06, and E28 joins it with E08. S44, the findings of Sonar, after E04, E06 and E10, and S46, its findings of style, after S44 and E14. E21 after E04 and E09. E27, the README of the environments, after E21, E22 and E23 |
| 3 Could | The label of development, names that look empty, two agents on one policy, what the review of E34 left, a slow login that fails a test, what the README does not say, sorted lists, a table of the environments and what the first real use showed | E26, S17, E36, S11, S50, in this order ([After E34](#after-e34)), then S51 and S19 ([S19 comes back](#s19-comes-back)), [S53](stories/S53.md), and after the last release [S61](stories/S61.md), the logs of the API in one file. S51 is of this level only because it needs S11, and a story of a higher level would stop the start of S19: it is not left out, because `ENUNCIADO.md` asks for its first criterion |
| 4 Not in this delivery | The application on AKS, and the three accepted limits of `Log out`: another tab during the question, a reload or closed tab, and a login that lives on after `Your session has ended`. Since 2026-12-28 also: quote numbers and search, undoing a scheduled endorsement, approval of large changes, clearer code, repeated code, scanning and metrics, load test | E11, E24, S33, S34, S35, S32, S12, S30, S38, S27, E07, S10. Of this level too, but on `main` since 2026-12-29: [S55](stories/S55.md), [S60](stories/S60.md), [S62](stories/S62.md), [S63](stories/S63.md), [S64](stories/S64.md), [S65](stories/S65.md) |

Decided by the person who delivers on 2026-12-26, four days before the delivery: level 2 is what is delivered. Level 3 is built only if there is time, and level 4 most likely not. The README names what is missing.
Changed by the same person on 2026-12-27: E13, the backend on Azure, goes from level 3 to level 2 and is built right after E08. It is finished without Azure. That it runs there is confirmed by a person, and nothing says so before.
Changed by the same person on 2026-12-28: [E34](stories/E34.md), a merge that reaches the backend on AKS by itself, enters level 2, before S45. E11 and E24 stay in level 4.
Decided by the planner on 2026-12-28, after E34: eight stories go from level 3 to level 4, and S19 comes back the same day. [What stays out](#what-stays-out) has the reasons. The person who delivers has not confirmed it yet.
Changed by the person who delivers on 2026-12-28: [E35](stories/E35.md), production with its backend on AKS and development only on the Mac, enters level 3. See [Production on AKS](#production-on-aks).
Wished by the person who delivers on 2026-12-28, for after the last release: [S60](stories/S60.md), one factory for a new policy, in level 4.
Wished by the person who delivers on 2026-12-28, for after production was seen on AKS: [S62](stories/S62.md), the logs of the API on AKS in Azure, in level 4.

For 29 December: [S64](stories/S64.md) moves `deploy/`, `infra/` and `docs/` to `extras/`. It comes after [S62](stories/S62.md) and [S55](stories/S55.md), and had to be merged at 14:45. The person who delivers moved this hour twice on that day, from 13:00 to 14:00 and then to 14:45. It is of level 4, because it needs S55, S60 and S62, which are of that level. S57, S58 and S59 are not built. The person said yes to building it on 2026-12-28, and to its protected files on 2026-12-29: "What the person approves" in the story.

### The README is divided

Decided by the person who delivers on 2026-12-29, about 20:00. The README had about 4,600 words. In two steps on that day it became the form of the client again, with short answers: about 850 words, of which about 400 are the client's own.

| What moved | From the main README | To |
|---|---|---|
| Second step: how to run, required programs, demo data, tests, hooks, format, the path of 10 minutes, the pictures, the known limits, what is not in the delivery and what is done | "Start here", "The pages", "How to run the tests" and "Observations" | [`prueba/src/README.md`](../src/README.md), the same headings. The main README keeps the commands to start and to test, and the most important limits |
| Second step: the folders | "What each folder contains" | The main README has three rows. `prueba/src/README.md` has the folders of `prueba/`, and `extras/README.md` its own |
| The environments: the complete table and a part for each one | "Where it runs" | `extras/README.md`, "Where it runs". Its first lines have the warning about the cost of AKS. The main README has neither any more: the first step still left a short table there |
| Kubernetes and Azure | "Run on Kubernetes" and "Azure" | `extras/README.md`, the same headings |
| The logs | "Search and logs" | [The README of the backend](../src/backend/README.md#logs), "Logs". "Search and logs" of `prueba/src/README.md` has the link |

- **No sentence about what was seen on AKS or on GitHub changed.** One of them stood in the main README twice, and is now once in `extras/README.md`.
- **The main README has fewer decisions, options and corrections.** The others are in the ADRs, `decisions.md`, `hld.md` and `ai-log.md`. [How the harness works](harness.md) is new.
- Earlier stories name the old places: E12, E13, E19, E27, E35, S08, S09, S26, S31, S40, S51, S53, S61, S63 and S64. Their criteria are valid at the new place, and their tests keep the IDs of the criteria. S64_AC1 says that `extras/` has exactly three folders: now it has `README.md` too.
- **The yes for the tests of the first step:** "You may change the README tests so that they check the same sentences at the new place, but drop none."
- **The yes for the tests of the second step** came on the same day, about 21:20, with the lines in `extras`, `interface`, `quality` and `terraform`. The short table left the main README, so nothing checks any more that this file shows the four environments. `extras/README.md` is checked for them.
- **No complete check before the merge,** by decision of the same person, about 20:03: only the tests that read `README.md` and the guides in `extras/`, and the checks of format and lint. The complete check is the run on GitHub after publishing. There is no story and no gate of the harness for it.
- **To take it back,** if that run is red because of it: one `git revert` with all the commits whose title starts with `README form: ` or `README split: `, the newest first. They change nothing else.
- A changed README of the backend makes Docker build the API again, because `.dockerignore` does not leave it out. The image has only the `jar`, not this file.

### After E34

Decided by the planner on 2026-12-28, 05:20, with S45 being merged. **The first delivery on GitHub, the work of a person on AKS, the final verdict and the delivery report wait for none of these stories.**

| Order | Story | What it brings | Risk |
|---|---|---|---|
| 1 | [E26](stories/E26.md), at once | A person has two environments that look the same, both at `localhost`. The header and the tab say which one is development. The last release shows it: development has the label, production does not, with the same image | Small. The start of the login and the header. Two earlier tests change |
| 2 | [S17](stories/S17.md), beside E26 | A name that looks empty is refused, and a broken character is no longer stored as `?` | Small. Four fields, no migration, no change of the page |
| 3 | [E36](stories/E36.md), as soon as a verifier is free | A slow login no longer fails a test of the page, as in the check of S17 on 2026-12-28. It protects the four runs of step 7 | Small. Only tests, but the start of almost every test of the page |
| 4 | [S11](stories/S11.md), when a verifier is free | An agent learns early that a colleague changed the policy. The data is already safe without it | Medium. The page that changes money |
| 5 | [S50](stories/S50.md), in the gaps | The message, texts and tests that the review of E34 left | Small. Only `deploy/aks/`, so it needs no release |

They share no file of the product, so they are built beside each other. `aks.spec.ts` of the verifier is changed by E26 and S50: the second one joins it by hand. E36 changes `login/login.ts` and `login/login-fails.spec.ts` of the verifier, which E26 and S17 do not. Merges stay one after another.

- **The last release is the one of step 7 of "The first delivery" in `deploy/README.md`,** the delivery on GitHub and not the one to AKS. It takes what is on `main` when the person begins that step, also if that is only E26. Nobody waits for a story. All go to GitHub in one pull request with the sentence of step 7, so they cost no run more.
- **It is the third release.** The person who delivers decided for one before it: "One more release before?" below.
- **Between steps 2 and 6 nothing goes to `main` on GitHub.** A merge into the local `main` is no problem, because the steps read `origin/main`.
- **After step 7 has begun, E26, S17, E36 and S11 are not merged any more:** each would need one more release after the last one, three or four runs of about 75 minutes. S50 may.

| At the latest | Must be true, else the story stays on its branch |
|---|---|
| 28 December, 12:00 | The tests of E26 and S17 are sealed |
| 28 December, 17:00 | The tests of S11 and E36 are sealed |
| 28 December, 22:00 | The code of the three is complete |
| 29 December, 08:00 | E26, S17, E36 and S11 are merged. Then step 7 begins: four runs, about 5 hours, or three if the pull request into `release` is opened at once |
| 29 December, 12:00 | S50 is merged. After it nothing |

If it gets short, leave out in this order: S50, S11, E36, S17, E26. A story whose review fails twice also stays on its branch.

#### One more release before?

**Decided by the person who delivers: yes.** The second release reached production on 2026-12-28 at 12:55, as another session reported.

- **The third release is the last one,** planned for the evening of the same day, with everything that is on `main`, also E35. It starts only when all checks are green and that person says yes.
- **This page does not say that it arrived.** After `git fetch origin`, `git log origin/deployed/prod` shows what production has. Until the third one is there, production stays at the second one, and production on AKS cannot be created.

What was known before the decision: `main` on GitHub was at `d2c4161`, with E27, S47 and S49, and all its checks were green, as the coordinator reported. Production had the version of the first release, of 2026-12-27, with the fault that S49 corrects: very rarely, a save of a locked policy gets `500` in place of `409` or `503`. Nothing is stored wrongly. This has nothing to do with AKS.

| | If that version is released first | If not |
|---|---|---|
| The release of step 7 | The third one, with everything merged by then | The second one, with everything merged by then |
| Production gets S49 | About 2.5 hours after the pull request into `release` is opened | With the last release, on 29 December |
| What it costs | Steps 4 and 5 of `deploy/README.md` once more: two runs of about 75 minutes, one after the other, for the pull request and for `release`. The run of `main` is done. The minutes of the person were not measured | Nothing |
| What waits | Until the pull request into `release` is merged, nothing goes to `main` on GitHub: not E34, S45 or a later story. Merges into the local `main` go on | Nothing |

- 75 minutes were measured for `main` on 2026-12-28 ([E27](stories/E27.md)). The 2.5 hours are calculated from it.
- **The moments above stay the same in both cases:** they count back from the last release. So one before it makes sense only if its run of `release` has ended by 29 December, 08:00: its pull request is opened by 05:30 at the latest. Later, the last release brings S49 too.

#### Production on AKS

Decided by the person who delivers on 2026-12-28: [E35](stories/E35.md) is built before the last release, because it fits. Creating AKS and the release each need another yes.

- **Order:** S19, then S53 (the table of the environments in the README), then E35. S53 and E35 change the same READMEs, so they are never built together.
- **Given up** if its last complete check has not started on 29 December at 06:00, or at its second failed review. Then `deploy/aks/` delivers development, as today, and production stays on the Mac.
- It goes to GitHub with the last release and costs no run more. Production on AKS can be seen for the first time after that release, and a rollback there only after one more.
- It goes in the first version after it is done. E24, both environments complete on AKS, stays in level 4.

#### S19 comes back

Decided by the planner on 2026-12-28, 11:00. The person who delivers asked for [S19](stories/S19.md), sorted lists, on 2026-12-24, and has not been asked about its return. A no from that person takes it out at any moment.

It had left because there was no time for it beside S11 and S17. S17 is on `main` and S11 is in its last check, hours earlier than planned. S19 is specified, its page and its indexes were tried, and it shares no file with S11.

| | |
|---|---|
| How long | About 5 hours, and 7 to 8 with one failed review: about 2 for the tests, 1.5 for the code, 1.5 for the check and the review. Estimated from the times of S22, S31 and S39 |
| What can break | The lists of R06 and R07, which work today. Without `sort` the query stays the one of today, and the tests of S18, S22 and S24 keep checking it. The migrations only add indexes |
| Most likely failure | The sign of the order over the text of a header at 200% (S19_AC4) |

| 28 December, at the latest | Must be true, else S19 stays on its branch |
|---|---|
| 15:00 | Its tests are sealed |
| 18:00 | Its code is complete |
| **22:00** | **It is merged.** A second failed review ends it before |

- **The final verdict does not wait.** It begins when S11 is merged, with everything except the order of the lists. What it finds goes before S19: [S51](stories/S51.md), what the README does not say and an old picture. It is merged before the complete check of S19 begins, or after S19, never during that check.
- `work.py final` needs every story finished or parked. It runs when S19 is merged or given up, so at 22:00 at the latest. That leaves about 9 hours for a correction before step 7 at 08:00.
- S19 goes to GitHub with the last release, and costs no run more. For an additional release before it nothing changes.

#### What stays out

No requirement of `ENUNCIADO.md` needs one of these stories. Two are close to one: **S12** to R03, which is complete only under the assumption A9, and **S30** to R07, which asks for a review of quotes and not of changes. Both have to be named in `delivery.md`. The README names every row with "Yes" (S51).

| Story | What is missing without it | What it would need | In `delivery.md` |
|---|---|---|---|
| S12 | An agent cannot undo a scheduled endorsement. It blocks every change dated before it, and only a cancellation is possible | Its specification, the API, how a reversal is stored, the page. After S11 | **Yes: A9, high impact** |
| S30 | A large endorsement needs no second person | S12, a new table and new endpoints | **Yes: known gap of R07** |
| S32 | A quote has no number and cannot be searched. The search of policies finds the text only as it is typed, not its words in another order | S19, its specification, a new column with a sequence, a new search | Yes, one line |
| S38 | A preview can wait 2 seconds and get `503` while five saves wait for a lock (S38_AC1). Nothing is lost. The rest is only structure | A small story for S38_AC1. The rest changes code that is checked | Yes, one line for the preview |
| S33 | If the application is opened in another tab while the login server asks about the logout, `Logout` fails there and says so | A trial with Keycloak: it may not be possible without changing it | Yes, one line for the three |
| S34 | A reload or a closed tab just after `Log out` can leave the session open, for up to 30 minutes without use | A mark in the browser, specified together with S33 | The same line |
| S35 | After `Your session has ended`, `Log in again` can open the application without a password | A complete logout in that message | The same line |
| E07 | Nothing for an agent. No check looks for vulnerable versions, and there are no metrics | A scanner in CI, which could stop a release for a reason outside this repository | Yes, one line |
| S10 | Nothing for an agent. No response time is promised | A stored summary of `/load-test` | Only if a run is named, with its machine |
| S27 | Nothing for an agent. Some code is repeated, mostly in tests | A tool that finds it, and one shared part for two forms | No |
| E11 | Nothing for an agent. The complete application has not run on AKS | A person with an Azure account, and evidence that it runs | Yes: not built, and nothing says that it works there |
| E24 | The same, for two environments | E11 with its evidence | The same line |

### Until the delivery

Decided on 2026-12-26, so that the delivery of 2026-12-30 has as much as possible.

**First: E29,** since 2026-12-27. The first run on GitHub is red, and nothing more is published until E29 is on `main`. Only S36, which is already being verified and changes the same file, comes before it. The others go on being built.

**Then E08, before E06 is published on GitHub:** it raises the limit of a run from 90 to 120 minutes, and with E06 a slow machine needs about 95. The run of E29 does not wait for it. The repository is public since 2026-12-27, before E28 is published ([E08](stories/E08.md), "How long a run takes").

**E30 now, E31 after E08,** since 2026-12-27. A run on GitHub failed because `public.ecr.aws` refused an image. E30 changes the registry in two Dockerfiles. Its first complete check then failed on Ubuntu because builds of Terraform changed the network of the browser, so it also takes the network from those builds. It shares no file with E08, so neither waits for the other. S44 changes `infra/Dockerfile` too, and comes later. E31 makes a refusal end a run at once. It changes `verify.sh`, as E08 and E28 do.

**E33 now, before every story that has not started,** since 2026-12-27. While a healthy but slow Keycloak gives its keys, the API answers `503` to all but one of the requests that wait. Until E33 is on `main`, any complete check can fail for that in `errors/own-copy.spec.ts:142`. It is small, needs no cluster and shares no file with an open story. Merge it before the next complete check starts.

**What is on `main` on 2026-12-27, 07:40:** E04, E05, S37, S39, S36, E29, S40, S31, E30, S41. S09 passed its review and is merged after E08. The complete checks of E06 and E08 run.

**What runs beside what,** decided on 2026-12-27. At most three complete checks run at the same time, of them one with a cluster on each of the two Docker machines of the Mac. Who is ready goes first, in this order:

| Story | Starts when these are on `main` | Never together with, because of |
|---|---|---|
| E08, then S09 | | |
| E06 | | E09, E21: `deploy/` |
| S42 | On `main` since 2026-12-27 | |
| E33 | At once. The second computer can check it | Nobody |
| E31 | E08 | E28: `verify.sh` |
| E13 | E08 and S44, and the yes of the person who delivers to the change of the login | S44: `infra/README.md`, `infra/aks/README.md`. S45: `core/login/`. E27: `README.md` |
| E14 | E08, only while E09 is open | E28, E22: `verify.yaml`. S43: `prueba/tests/pom.xml` |
| S44 | E08, S09, E06. Before E13 | E13, as above. S45: `shared/`. S09: `run.sh` |
| E09 | E06 | E21, E22, E23: `deploy/` |
| S43, Java | Both are on `main` since 2026-12-27, S09 and E14: it can start. Without a cluster | Nobody |
| E28 | E08, E09, and E31 and E14 if they have started | E31, E14, E22 |
| E21 | E09. Beside E28, each on its own Docker machine | E22, E27: `deploy/README.md` |
| E23 | E28. Beside E21 and E22 | Nobody |
| E22 | E28 and E21, which refuses the cluster of the other environment (E21_AC6) | E14, E28: `verify.yaml`. E21, E27: `deploy/README.md` |
| S46, the style that Sonar found | S44, E14. Only when none of E09, E28, E21, E22, E23 and E13 waits for the same place | S45: `shared/amount.pipe.ts` |
| S47, what Sonar reads | On `main` since 2026-12-28 | Nobody |
| E34, the backend of development on AKS | On `main` since 2026-12-28, 05:16, reviewed in a rehearsal in kind. On AKS only a person can see it | Nobody. A rehearsal never shares a Docker with the tests with a cluster |
| E35, production on AKS | S19 and S53. Without a cluster, except the rehearsal of the reviewer | S53: `README.md`, `deploy/aks/README.md` |
| S45, the page | Everything that it waits for is on `main`. It is being merged | E26, S11: `src/app/` |
| E26, S17, E36, S11, S50 | E26 and S11 after S45, the others at once: [After E34](#after-e34) | Nobody |
| S19 | At once, also while S11 is checked | Nobody |
| S51, the README | At once. Without a cluster | Nobody. Not merged during the complete check of S19 |
| S48, GitHub was red since E13 | On `main`, and all checks are green on GitHub since 2026-12-28 | Nobody |
| S52, GitHub is red since S11 | At once. Without a cluster. Merged after S51 and before the complete check of S19 | Nobody |
| [S63](stories/S63.md), the unit tests of the page move to `prueba/tests/frontend/`, wished on 2026-12-28 | After S64, with a complete check of its own on top of it. The person said yes to building it on 2026-12-28, and to its protected files on 2026-12-29. Of level 4, as S64. Given up if it is not merged on 29 December at 17:00. The release does not wait for it | S64: `README.md`, `sonar-project.properties`, `quality/analysis.spec.ts` |
| S53, the environments in the READMEs | At once. Without a cluster. Merged after S19 | Nobody. E35, if it comes: `README.md` and `deploy/aks/README.md`, S53 first |
| S49, a rare `500` of a locked policy | At once. Without a cluster | S17: `ProblemAdvice` |
| E27 | S48, for its first step on GitHub. E21, E22, E23, E28, and E13, for three corrections in the READMEs of `infra/`. Without a cluster, on any machine. Its tests and texts can be written before, on a copy with the four | Every story with `README.md`. With E13 there is no conflict in Git |
| [S65](stories/S65.md), a test of the logs of AKS that fails by chance, found on 2026-12-29 | On `main` since 2026-12-29, before S64. Without a cluster | S64: `terraform/aks-steps.sh`, `terraform/aks-steps.spec.ts` |

- **The board does not see the files of the verifier.** `ci/workflows.ts` and `ci/publish.ts` are changed by S44, E14 and E28, and what E28 expects of `verify.sh cluster` by E31: the pairs are in [E28](stories/E28.md), "Joined with other stories". `script.spec.ts` and the false programs of `kubernetes/` are changed by E09 and E21. The second one joins them by hand and runs its tests again before the seal.
- **E31 and E14 must be merged before E09 is, or they wait until after E28 and E22.** Nothing holds back the critical path.
- **E13 and S44:** S44 is sealed and merged first, since 2026-12-27. Before, it was E13. The login part of E13 waits for an answer of the person who delivers, and E13 joins what both change ([E13](stories/E13.md), "With other stories").
- **What E13 pushes back.** Nothing of the critical path: it leaves `verify.yaml`, `verify.sh` and `deploy/` alone. It takes one of the six developers and complete checks without a cluster, for which S42, E31, E14, S44, S43, S45 and E27 also wait. It comes after S44, and S45 waits for both, because E13 changes the login of the page. So **S45 is the first one that may not be ready by 2026-12-30**, then S43. It also needs hours of a person in Azure, and first an image that has E13. CI publishes since 2026-12-27, and its images can be read without a login (E08). E13_AC6 to E13_AC8 may still not be seen before the delivery. What it can leave out is in [E13](stories/E13.md), "If time is short".

**The critical path** is E06, E09, E28, E22, E27. Each one waits for the one before, and only the Mac can check the first four. E21 runs beside E28, and since 2026-12-27 E22 waits for both, so E21 may not be later than E28. E23 runs beside E22. From `.harness/log.jsonl`: 7 of the last 10 enablers failed their first review, and one failed review with a cluster costs 3 to 4.5 hours.

| On `main` at the latest | If not, in that hour |
|---|---|
| E06: 2026-12-28, 13:00 | Ask the person who delivers again: E22 and E23 stay by decision, the list below has no story of this path, and so it does not make it shorter |
| E09: 2026-12-28, 18:00 | The same |
| S42, S44 and E14: 2026-12-28, 20:00. After them come S46 and then S45. S43 waits for none of them | The person who delivers decides with the list below |
| Everything: 2026-12-29, 12:00 | It stays on its branch. The afternoon is for the steps of a person on GitHub, in one list in [E27](stories/E27.md), "The first delivery": until both environments work, three runs of about 75 minutes one after another, or two if the first pull request into `release` is opened at once. The one of step 7 adds three or four. 64 were measured in the first release on 2026-12-27, and about 75 for `main` on 2026-12-28 (E28) |

- **E34 kept its moments:** merged on 2026-12-28, 05:16, before step 2 of the first delivery. The steps of a person are in [its story](stories/E34.md#what-the-person-does), and the results of the review [above them](stories/E34.md#what-the-review-saw).
- **Three complete checks at a time,** since 2026-12-27: the two Docker machines of the Mac and the second computer. The Mac takes the ones with a cluster, one on each Docker machine: E06, E09, then E21 and E28, then E22. The second computer takes only checks without a cluster.
- **GitHub has Docker 28.0.4, our computers 29.x.** If a story uses something of Docker that no test used before (a mount, a network, an option), its reviewer runs its tests once with 28.0.4, as [E05](stories/E05.md) describes. Since 2026-12-27, because of [S48](stories/S48.md).
- **What Sonar found in E06** needs no new story, decided on 2026-12-27: S44 corrects one finding, the draft of E09 one more, and the others are accepted in [E06](stories/E06.md), "What Sonar found".
- **What Sonar found after S47** needs no story before the delivery, recommended on 2026-12-28: 13 new findings, all with a reason to accept them, in [S47](stories/S47.md), "What came back".
- A merge makes every other story that is being verified repeat its complete check. So merge what is approved before the next complete check starts.
- **A draft of tests** is written in a copy, before the story before is merged. It is not sealed. When the last story of "Sealed after" is merged, the verifier prepares the story as usual, takes over the draft and compares the last column:

| Story | Draft now, from | Sealed after | Compare then |
|---|---|---|---|
| S39 | `main`. No draft: it can be sealed now | | After E04: the helpers of the login |
| S37 | `story/E04` | E04 | Its new files, `ARC-15.patch`, and the numbers of tests, mutations and classes |
| S36 | `story/E04` | S37 | Packages and folders, `ArchitectureRules`, `ProjectLayoutTest`, the test of E04_AC4 |
| E08 | `story/E05`: E08_AC5 and the steps of `publish`. The rest when E05 is specified again | E05 | `ci/workflows.ts`, the version of Compose, the steps of `verify` |
| E09 | `story/E06`: the tests without a cluster, and the Git server and registry | E06 | The functions of `cluster.sh`, `cluster.ts`, `script.spec.ts`. E06 changed them on 2026-12-27: the table in "Tests" of E09 says what changes in the draft |
| E21 | Written on 2026-12-27, from `story/E06` and the draft of E09 | E09 | "Changes in the draft" of E21 |
| E28 | Second draft on 2026-12-27, from `story/E08`, `story/E06` and the second draft of E09. E28_AC2 did not run in a cluster yet. The story changed after it: the name of each image in step 0 | E09 | "Joined with other stories" of E28, the functions that skip a test with a cluster (E06, E09), `verify.sh` if E31 came first |
| E23 | `main`: E23_AC1 to E23_AC3 | E28 | The file of the images (E09), the version of `actions/checkout` (E05), the job `deploy` for E23_AC4 |
| E22 | The drafts of E09 and E28: E22_AC1, E22_AC3 and E22_AC4 without a cluster, and E22_AC2 after the draft of E28 | E28 | `overlays/prod`, `argocd/prod.yaml` and `environment.sh` (E09), the job `deploy` (E28) |
| E27 | E28, E21, E22 and E23 joined, in the order of "Built before its start" of E27 | E28, E21, E22, E23 and E13 | `deploy/README.md`, `README.md`, and the usage of `cluster.sh`, `environment.sh` and `verify.sh` |
| S42 | `story/S41`: the few tests of the verifier | S41 | The folders of S41 |
| S44 | Written on 2026-12-27, from `story/E08`: all but `kubernetes/manifests.ts` | E06, E08 and S09 | The lines of its table in `manifests.ts` (E06) and `ci/` (E08), and the conditions of `run.sh` (S09) |
| E31 | `story/E08` | E08 | `verify.sh`, if the check of E08 changes it |
| E14 | Written on 2026-12-27, from `story/E08` | E08 | The table in "Tests" of E14 |
| S43 | Written on 2026-12-27, tried on `main` with E14 and S09. It can be sealed now | | Nothing, if `main` has not changed the files of S43 |
| E13 | Written on 2026-12-27, from `story/E08` | E08 | `ONE_FILE_AT_A_TIME` in `playwright.config.ts`. Sealed again after S44: `terraform/files.spec.ts`, and `byName` in `remote/entra.ts`. With it, the tests of the early review ("Who does what" in the story) |
| S31 | `story/E04`: the API and the pages | S36 and S39 | The folder of the acceptance tests (S37), and the form, hint and message of the amount (S39) |
| S41 | `main` with `story/S40` and `story/S31`. Written on 2026-12-27 | S31 | It uses no new file of S31. Run it again on the merged `main` |

  The next drafts: E13, E14, S43, then E22. S46 from `story/S44`, compared with `quality/sonar.spec.ts` after the merge. No draft for S45: it needs the final files. E27 can be drafted since 2026-12-27, on E28, E21, E22 and E23 joined.
- **Only if the time is not enough,** the person who delivers decides on the evening of 2026-12-28 what leaves the plan, in this order: E31, then S43_AC6 and S45_AC6, then all of S45, then S47 (an assumption of the planner: nothing needs it), then S46, and only then parts of E13 ("If time is short" there). **S45 before S46:** said by that person on 2026-12-27. **S45 goes before E13, and E14 stays complete:** both reported on 2026-12-27 by another session of the person who delivers. S41 and S42 are done. E22 and E23 stay. **S45_AC5 has left the plan on 2026-12-28,** as S45 recommended: its script goes to `.claude/scripts/`, and the person who delivers has not approved a change there. It can come back as a story of its own. The rest of S45 stays in the plan until 2026-12-29, 12:00. What leaves is named in the README, and is taken out of the `depends_on` of the others.

**Open for the person who delivers, to confirm at the end:**

- **E32, repeat failed browser tests once:** agreed on 2026-12-27, but only a draft that is not on `main`. Before or after the delivery is that person's decision.
- **Outdated sentences in `.claude/rules/`:** only that person changes them. The exact words are in [S40](stories/S40.md), "A person does this, never an agent", and in [E04](stories/E04.md#proposals-for-the-person-who-delivers).
- **The quality gate of Sonar is red:** only that person sets the status of the two bugs and the seven vulnerabilities that cause it. The reasons are in [S47](stories/S47.md) and [S44](stories/S44.md).

Each version works by itself and gets a Git tag only when all its checks pass. Unfinished work stays on its branch. Until S40 the README says what is not in `v1.0`. From then on it says how to see what is done, and names what has left the plan. A later story changes it only if it makes one of its sentences
false (`stories/S08.md`).

| Version | Content | Stories |
|---|---|---|
| `v1.0` | The complete application with Compose | Level 1 |
| `v2.0` | Login, CI, published images | E18, E19, E04, E29, E30, E31, E33, E25, E05, E08, E14 |
| `v3.0` | Local development and production environments with Argo CD, production only from the branch `release` | E06, E09, E28, E21, E22, E23, E27 |
| `v4.0` | The backend runs on Azure Container Apps, created with Terraform | E20, E13 |
| `v5.0` | Terraform creates AKS | E10 |
| `v6.0` | The application runs on AKS | E11 |
| `v7.0` | Development and production on AKS | E24 |

The login comes before the changes of the pages. Its tests are written or planned for the pages of today, and each later story is then built and tested once, with two real agents (S31_AC4). The price: S31 takes one screenshot again and changes the steps of the README that E04 writes.
E05, E08, E14, E06 and E09 were of type `story`, and E10 of level 3, until E19 failed three reviews on 2026-12-26: the harness builds no story while an enabler of its level is open, so they waited for a login that they do not need. They are now enablers of level 2, with E20, the part of E13 that needs no login, and are built beside it. E21 then adds the login to the cluster. Since the same day a story waits only for what is in its `depends_on`, not for every enabler of its level: S29 for the login, and S31, S11 and S09 also for S36, so that the later pages start with the new folders and version. A person confirms the first run of E05 and E14, and everything in Azure, afterwards. For E14 the coverage was seen on 2026-12-27 (E14_AC5).

S09, S11, S17, S19, S31, S36, S37, S39, S40, S41, S42, S43, S44, S45, S46, S47, S50, S51, S52, S53, S61, E26, E34 and E36 go in the first version after they are done, and so do the stories of level 4, if somebody builds them after the delivery. Next, not planned: the page in the cloud, with a public domain.

Concurrency tests are part of S02, S03, S04 and S07. S13 adds ten agents at once and a save that gets stuck. S11 only helps the agent: the data is already safe without it. Architecture tests are part of E01. If time runs out, cut from the bottom and say so
in the README.
