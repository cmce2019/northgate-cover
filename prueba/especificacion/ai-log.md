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
