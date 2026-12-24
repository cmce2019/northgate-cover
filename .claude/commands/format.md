---
description: Correct the format of the Java and TypeScript code
argument-hint: "[backend|frontend]"
---
Format the part `$ARGUMENTS`, or both without an argument. From the root of your checkout or worktree:

- backend: `(cd prueba/src/backend && ./mvnw -B -ntp -q -Pquality spotless:apply)`
- frontend: `(cd prueba/src/frontend && { [ node_modules/.package-lock.json -nt package-lock.json ] || npm ci; } && npm run format)`

Report the files that changed, with `git status --short`.
