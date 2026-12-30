# AI log

Real mistakes of the AI that changed the product, and their corrections. "The person" is the author of this repository. The roles of the AI are in [harness.md](harness.md), and IDs such as S02 and E04 in [stories.md](stories.md).

The first three were corrected before the first commit of the specification.

| Date | Where | Wrong | Found by | Correction |
|---|---|---|---|---|
| 2026-12-23 | `spec.md`, A3 | It used exact annual premiums for the additional premium, and the design rounded ones: 847.69 or 847.68 | AI review of the specification, which recalculated the amounts | A1 and A3 say when to round. Case in R03_AC2 |
| 2026-12-23 | `hld.md`, design of `Policy.endorse` | A cancelled policy with a wrong value would answer `INSURED_VALUE_OUT_OF_RANGE`, not `POLICY_CANCELLED` | AI review of the specification | It asks for the premium after its own checks |
| 2026-12-23 | `spec.md`, R07 | Four decisions written as requirements: a review is final, does not extend the quote, needs a comment, and new thresholds are only for new quotes | AI review of the specification | Now assumptions: A15, A24 to A26 |
| 2026-12-23 | `spec.md`, first text of A9 | No cancellation before a scheduled endorsement, but R04 allows it | The person, with questions about the assumptions | The cancellation first reverses later endorsements: R04_AC7 to R04_AC9 |
| 2026-12-23 | `hld.md` | No maximum wait for a locked policy | The person asked: ten agents on one policy? | S13 limits waits and simultaneous saves |
| 2026-12-23 | `hld.md` | No design for logs: rejected requests were in no log, and nothing showed which transactions were saved or rolled back | The person asked how logging works, also between transactions | S14 and S15: one log line for each request and each transaction |
| 2026-12-23 | `premium_movement` | No column gave the order of the movements | AI check of S02 | Column `number` |
| 2026-12-23 | `spec.md`, errors | "Not found" before "repeated key", against the design | AI check of S02 | The order of the checks of an issue is written |
| 2026-12-23 | `spec.md`, R07 | It said that variables change the thresholds, but `compose.yaml` did not pass them, so they would do nothing | AI check of S07 | S07 added them to `compose.yaml` |
| 2026-12-23 | `compose.yaml` | The backend was administrator of PostgreSQL, so it could remove the trigger of the movements | The person asked about personal data | S16: a user with minimum permissions |
| 2026-12-24 | S02 | Accepted keys and `quoteId` that are not UUIDs: `1-1-1-1-1` issued a policy. Groups that are too long were cut, so two different keys could count as one | AI reviewer, with requests to the application | Only the 36-character form (`StrictUuid`), in the last commit of S02 |
| 2026-12-24 | S05 | A version that starts on the cancellation day would look `Scheduled`, but never comes into force | AI test writer, before the code | `Not in force`, in R05_AC2 |
| 2026-12-24 | S05 | The browser decided which versions come into force, but business rules belong only in the domain | AI reviewer. All criteria passed | `Policy.versionStatesOn` decides, in the last commit of S05 |
| 2026-12-24 | Page, S01 to S05, S07 | No visual design in the specification: the pages looked unfinished | The person, from screenshots of the running application | S18: Angular Material and AG Grid |
| 2026-12-24 | S18 | The mockups were made when S18 was almost built, and were in no story, so the pages did not look like them | The person, comparing them | S22 and S23 |
| 2026-12-24 | S23 | After a lost answer, the page would never send the same key again, against R03_AC8 and R04_AC6 | AI test writer, before the code | The question opens again and sends the same key |
| 2026-12-25 | Lists, S06, S07 | No index for "newest first": 88 requests per second with 100,000 policies and 50 users | Load test that the person asked for | S24, two indexes: 431 per second in the trial |
| 2026-12-25 | S18, S22 | The same main button `New quote` on the policies and on the quotes, and a wrong link `Back to policies` on the page of a new quote | The person asked about the button. The link was found while answering | S26: a quieter button on the policies, and the link `Back to quotes` |
| 2026-12-25 | `QuoteStatus.java` | `Ready` for a quote whose start date has passed, which cannot be issued | AI that used the application as an agent, asked for by the person | S31: `START_DATE_PASSED` |
| 2026-12-26 | `JpaPolicyRepository` | Three queries without a lock mixed two states: a preview showed 115.18, not 492.15. No wrong save was found | A Java test that failed once, then AI verifier and planner | E25: one query |
| 2026-12-26 | `policy-page.ts` | One file of 496 lines loaded, previewed, saved and drew everything | Two AI reviewers, in a review that the person asked for | S42: divided by what each part does |
| 2026-12-26 | Unit tests | 39 of 749 passed without their logic, and 23 checked only structure or no logic of the product | AI reviewer, asked for by the person, who broke the code more than 250 times | S43 and S45: they check behaviour, and each new test must first fail |
| 2026-12-26 | E04 | Tomcat logged a complete invalid cookie, which can have a token. A zero byte in the name or ID of a token would give `500`. A copied token works up to 6 minutes after a logout, not 5 | AI reviewer, who sent a token in 27 other places | Tomcat does not log it, a token with a zero byte is refused, and A29 has the right time |
| 2026-12-27 | E04 | Without login keys the API could wait over 5 s: the search for the address had no limit | First run on GitHub: 5.11 s. Its DNS as the cause is a conclusion, not measured | E29: reading the keys ends after 3 s, so the API answers in 5 s |
| 2026-12-28 | `ProblemAdvice`, S13 | PostgreSQL rarely reports a lock limit as a cancelled statement: `500`. The first AI explanation was wrong too | A test that failed once, then a trial: 1 of 12,500 waits | S49: `503`, as for other waits |
| 2026-12-28 | `policy/validation`, `quoting/validation` | The same checks of texts and dates existed twice | AI analysis that the person asked for | S55: one package, `shared/validation` |
| 2026-12-29 | `prueba/tests/` | Many tests repeated a rule on several levels, or checked structure and texts | The person, reading the code | 1,259 Java cases became 334 (119 tests): each rule once, at most 10 tests for a story |
| 2026-12-30 | A9, `Policy.endorse` | A scheduled endorsement blocked every earlier one, but R03 allows any date from today. Known since 2026-12-23, and accepted as a limit | The person, from the list of known limits | S12: the earlier one takes back the scheduled one, as a cancellation does |
