---
description: Run the tests of one story, one Java test class, one browser test, the tests of the page, or a part of the checks
argument-hint: "story <ID> | <TestClass[#method]> | e2e <file> | page | architecture | backend | frontend | all"
---
Run the tests `$ARGUMENTS`. Docker must run. From the root of your checkout or worktree:

- a Java class: `(cd prueba/src/backend && find . -path '*/surefire-reports/*' -delete && ./mvnw -B -ntp test -Dtest='<TestClass>' -Dsurefire.failIfNoSpecifiedTests=false && ls */target/surefire-reports/TEST-*.xml)`. `ls` fails when no project has that class
- `story` and an ID, such as `S29`: `bash .claude/scripts/story-tests.sh S29`. Every Java and browser test with the ID in its name, and complete the browser files whose tests need each other. It starts its own copy for the browser tests and deletes it. Not while `./verify.sh` runs
- `e2e` and a file or folder of `prueba/tests/e2e/tests/`: `bash .claude/skills/steady-browser-test/browser-test.sh tests/<file>`. It starts its own copy and deletes it. While you write a test, `--keep` before the file makes the next run start sooner. Not while `./verify.sh` runs
- `page`: `(cd prueba/src/frontend && { [ node_modules/.package-lock.json -nt package-lock.json ] || npm ci; } && npm test)`
- `architecture`, `backend` or `frontend`: `./verify.sh <part>`
- `all`: `./verify.sh`, with the longest timeout. Not for a story that you build: the gate runs it when you finish. If you were given an environment file, load it in the same command

The Java tests must find Docker. If it is not Docker Desktop, for example Colima, put this first in the same command:

```bash
export DOCKER_HOST="${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}" TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE=/var/run/docker.sock
```

Without an argument, run the smallest of these that covers the files changed since `main`.

Report how many tests ran and each failure with its cause. Zero tests is a failure: the name is wrong. Do not change a test to make it pass.
