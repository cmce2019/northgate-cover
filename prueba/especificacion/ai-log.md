# AI log

Real mistakes of the AI that changed the product, and their corrections. IDs such as S02 and E04 are [stories](stories.md).

| Date | Where | Wrong | Found by | Correction |
|---|---|---|---|---|
| 2026-12-23 | `spec.md`, A3 | It used exact annual premiums for the additional premium, and the design rounded ones: 847.69 or 847.68 | AI review, which recalculated the amounts | A1 and A3 say when to round. Case in R03_AC2 |
| 2026-12-23 | `Policy.endorse` | A cancelled policy with a wrong value would answer `INSURED_VALUE_OUT_OF_RANGE`, not `POLICY_CANCELLED` | Same review | It asks for the premium after its own checks |
| 2026-12-23 | `spec.md` | Four decisions written as requirements | Same review | A15 extended, A24 to A26 added |
| 2026-12-23 | A9 | No cancellation before a scheduled endorsement, but R04 allows it | Questions of the person | It reverses later endorsements: R04_AC7 to R04_AC9 |
| 2026-12-23 | `hld.md` | No maximum wait for a locked policy | Question of the person: ten agents on one policy? | S13 limits waits and simultaneous saves |
| 2026-12-23 | `premium_movement` | No column gave the order of the movements | AI check of S02 | Column `number` |
| 2026-12-23 | `spec.md`, errors | "Not found" before "repeated key", against the design | Same check | The order of an issue is written |
| 2026-12-23 | `spec.md`, R07 | Variables for the thresholds that `compose.yaml` did not pass | AI check of S07 | Added to `compose.yaml` (R07_AC7) |
| 2026-12-23 | `compose.yaml` | The backend was administrator of PostgreSQL, so it could remove the trigger of the movements | Question of the person about personal data | S16: a user with minimum permissions |
| 2026-12-24 | S02 | Accepted keys and `quoteId` that are not UUIDs: `1-1-1-1-1` issued a policy, and two long keys could count as one | AI reviewer, with requests to the application | Only the 36-character form (`StrictUuid`), in the last commit of S02 |
| 2026-12-24 | `Quote.java`, S07 | A commit lost `reviewReasons()` and could not compile | AI developer. How is not recorded | The commit was corrected 15 seconds later |
| 2026-12-24 | S05 | A version that starts on the cancellation day would look `Scheduled`, but never comes into force | AI test writer, before the code | `Not in force`, in R05_AC2 |
| 2026-12-24 | S05 | The browser decided which versions come into force, against ARC-10 | AI reviewer. All criteria passed | `Policy.versionStatesOn` decides, in the last commit of S05 |
| 2026-12-24 | Page, S01 to S05, S07 | No visual design in the specification: the pages looked unfinished | The person, from screenshots | S18: Angular Material and AG Grid |
| 2026-12-24 | S18 | Mockups were in no story, so the pages did not look like them | The person, comparing them | S22 and S23 |
| 2026-12-24 | S23 | The story would never send the same key again after a lost answer, against R03_AC8 and R04_AC6. Sizes and two files missing | AI test writer and AI planner | Decided by the AI planner: S23_AC8, sizes from the pictures. Reviewed by the person |
| 2026-12-25 | Lists, S06, S07 | No index for "newest first": 88 requests per second with 100,000 policies and 50 users | Load test that the person asked for | S24, two indexes: 431 per second in the trial |
| 2026-12-25 | S22 | The same button `New quote` on two pages, and a wrong link `Back to policies` | The person asked about the button. The link was found while answering | S26 |
| 2026-12-25 | `QuoteStatus.java` | `Ready` for a quote whose start date has passed, which cannot be issued | AI that used the application as an agent, asked for by the person | S31: `START_DATE_PASSED` |
| 2026-12-26 | `JpaPolicyRepository` | Three queries without a lock mixed two states: a preview showed 115.18, not 492.15. No wrong save was found | A Java test that failed once, then AI verifier and planner | E25: one query |
| 2026-12-26 | E04 | Tomcat logged a complete invalid cookie. A copied token works up to 6 minutes after a logout, not 5 | AI reviewer, who sent a token in 27 other places | Log level, a check for a zero byte, the right time. Reviewed by the person |
| 2026-12-27 | E04 | Without login keys the API could wait over 5 s: the search for the address had no limit | First run on GitHub: 5.11 s. Its DNS as the cause is a conclusion, not measured | E29: 3 s in total. Reviewed by the person |
| 2026-12-28 | `ProblemAdvice`, S13 | PostgreSQL rarely reports a lock limit as a cancelled statement: `500`. The first AI explanation was wrong too | A test that failed once, then a trial: 1 of 12,500 waits | S49: `503`. Reviewed by the person |
| 2026-12-29 | `prueba/tests/` | Many tests repeated a rule on several levels, or checked structure and texts | The person, reading the code | 1,259 Java cases became 334 (119 tests): each rule once, at most 10 tests for a story |
| 2026-12-30 | A9, `Policy.endorse` | A scheduled endorsement blocked every earlier one, but R03 allows any date from today | The person, from the list of known limits | S12: the earlier one takes back the scheduled one, as a cancellation does |
