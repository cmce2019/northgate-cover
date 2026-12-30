---
description: Run the tests of one story, one Java test class, one browser test, the tests of the page, or a part of the checks
argument-hint: "story <ID> | <TestClass[#method]> | e2e <file> | page | architecture | backend | frontend | all"
---
Run the tests `$ARGUMENTS`, from the root of your checkout. Without argument: the smallest for the changes since `main`.

- Java class: `(cd prueba/src/backend && ./mvnw -B -ntp test -Dtest='<TestClass>')`
- `story`: `bash .claude/scripts/story-tests.sh <ID>`
- `e2e`: `bash .claude/skills/steady-browser-test/browser-test.sh tests/<file>`
- `page`: `(cd prueba/src/frontend && { [ node_modules/.package-lock.json -nt package-lock.json ] || npm ci; } && npm test)`
- `architecture`, `backend`, `frontend`: `./verify.sh <part>`; `all`: `./verify.sh`

Not `story` or `e2e` while `./verify.sh` runs. If Java does not find Docker, first:

```bash
export DOCKER_HOST="${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}" TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE=/var/run/docker.sock
```

Report the number of tests and each failure with its cause. Zero tests is a failure.
