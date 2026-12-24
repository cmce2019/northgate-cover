# AI log

- Real mistakes of the AI and corrections by a person. Nothing here is reconstructed or invented.
- Add an entry when it happens. The README takes its section about corrections from this file.

| Date | Where | What was wrong | How it was found | Correction |
|---|---|---|---|---|
| 2026-12-23 | `spec.md`, A3 | It said that the additional premium uses exact annual premiums, while the design and the reference code use rounded ones. Restaurant, 300,000 to 500,004 with 364 of 365 days left: 847.69 or 847.68 | Independent AI review of the specification, which recalculated the amounts | A1 and A3 say when each amount is rounded. The case is in R03_AC2 |
| 2026-12-23 | `hld.md`, `Policy.endorse` | It received a premium that was already calculated, so a cancelled policy with a wrong value would answer `INSURED_VALUE_OUT_OF_RANGE` instead of `POLICY_CANCELLED` | Same review | The aggregate asks for the premium after its own checks |
| 2026-12-23 | `stories/S06.md` | It said that the story changes only `search` packages, but the design also gave it the start page and the layout | Same review | The shared files are named in the story |
| 2026-12-23 | `spec.md`, assumptions | Four decisions were written as requirements, not as assumptions: a review is final, it does not extend the quote, new thresholds apply to new quotes only, the comment is required | Same review | A15 extended, A24 to A26 added |
| 2026-12-23 | Development process | Parallel stories had separate folders, but no rule for separate containers, databases, dependencies or cleaning | The person, reading the design | Rules for one independent worktree per story, tested with two real databases |
| 2026-12-23 | `stories/E01.md`, E01_AC4 | The test started copies on the fixed slots 1 and 2, which two stories built at the same time would share | AI check of the specification against the new rules | The test uses its own slot and its own slot + 100 |
| 2026-12-23 | `decisions.md`, A9 | Cancelling before a scheduled endorsement was forbidden, but R04 accepts any date from today to the end of the term | The person questioned the assumptions, and they were compared again with `ENUNCIADO.md` | The cancellation reverses later endorsements. R04_AC7 to R04_AC9 added |
| 2026-12-23 | `stories/E01.md`, E01_AC4 | The test of `./run.sh reset` used the own slot of the checkout, so running `./verify.sh` would have deleted the data of an application started with `./run.sh` | AI check while specifying E01 | The test uses its own slot + 100 and + 200 |
| 2026-12-23 | `stories/E02.md`, NFR2_AC2 | Two wrong fields must give two entries, but an unknown business type or date stops the JSON reader at the first one | AI check while specifying E02 | Enums and dates are text in request bodies and are checked with the other fields |
| 2026-12-23 | `stories/E02.md`, `ProblemAdvice` | It mapped unique key failures to `409`, but Hibernate reports every integrity failure with the same exception, so defects would also look like a conflict | AI check in the source of Spring 7.1 | The persistence adapter identifies a repeated key. The rest is `500` |
| 2026-12-23 | `hld.md`, concurrency | No maximum wait was defined for a locked quote or policy, so one stuck save could use up the connections | The person asked what happens with ten agents on one policy, and asked for a limit | S13 limits every wait and the simultaneous saves |
| 2026-12-23 | `decisions.md`, A9 | One endorsement scheduled months ahead blocked every earlier endorsement | Same review of edge cases | S12 lets an agent undo a scheduled endorsement |
| 2026-12-23 | `stories/E02.md`, query parameters | It said that a query record already reports every wrong parameter. If one cannot be converted, Spring Boot 4.2.1 loses the broken constraints of the others | The AI verifier, with a trial implementation. Confirmed in the source of Spring and with a small application | `ProblemAdvice` sets the validator with an `@InitBinder` |
