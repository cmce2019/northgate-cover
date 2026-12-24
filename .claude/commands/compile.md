---
description: Compile the backend, the frontend or both, as strictly as verify.sh
argument-hint: "[backend|frontend]"
---
Compile the part `$ARGUMENTS`, or both without an argument. From the root of your checkout or worktree:

- backend: `(cd prueba/src/backend && ./mvnw -B -ntp -q -Pquality test-compile)`
- frontend: `(cd prueba/src/frontend && { [ node_modules/.package-lock.json -nt package-lock.json ] || npm ci; } && npm run build)`

Report the exit code and each error with its file and line. Do not change code.
