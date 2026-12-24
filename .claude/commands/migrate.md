---
description: Apply the pending database migrations and show which ones ran
---
Flyway runs the pending migrations when the application starts. From the root of your checkout or worktree, with your environment file if you were given one:

1. `./run.sh`
2. `bash .claude/skills/new-migration/history.sh`

Report the migrations that ran now. If it fails, use the skill `troubleshoot-app`. Never change a table by hand.
