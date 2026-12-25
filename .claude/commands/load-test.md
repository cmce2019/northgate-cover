---
description: Measure this checkout under load in a temporary copy, and check that no data is wrong. About a minute
argument-hint: "[users] [policies]"
---
Run `bash .claude/skills/fast-queries/load.sh $ARGUMENTS` from the root of your checkout or worktree. Without arguments: 50 users and 100,000 policies. If you were given an environment file, load it in the same command.

It creates its own copy with invented data and deletes it at the end. Do not run it while `./verify.sh` runs.

Report the requests per second, the 95th percentile of each kind, every answer that is not 2xx, and the checks of the stored data. To understand them, use the skill `fast-queries`.
