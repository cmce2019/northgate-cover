#!/usr/bin/env bash
# Runs the acceptance tests of one story: every Java and browser test with its ID in the name. Must work with Bash 3.2.
set -euo pipefail

[[ $# -eq 1 ]] && [[ $1 =~ ^[A-Z]+[0-9]+$ ]] || { echo "Usage: story-tests.sh <ID>, for example S29" >&2; exit 2; }
id=$1
cd "$(git rev-parse --show-toplevel)"

# The Java tests do not read the context of the Docker CLI.
export DOCKER_HOST="${DOCKER_HOST:-$(docker context inspect --format '{{.Endpoints.docker.Host}}')}"
if [[ "$(uname -s)" = Darwin ]]; then
  export TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE=${TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE:-/var/run/docker.sock}
fi

found=
status=0
if grep -rqE --include='*.java' "void ([A-Za-z0-9_]*_)?${id}_" prueba/tests; then
  found=1
  echo "== Java tests of $id"
  (cd prueba/src/backend && ./mvnw -B -ntp test -Dtest="*#${id}_*+*_${id}_*" -Dsurefire.failIfNoSpecifiedTests=false) || status=1
fi
# <name> [argument]...: first-failure.mjs sets STORY_RESULTS, the folder where it wants the results also as <name>.json.
browser_tests() (
  if [ -n "${STORY_RESULTS:-}" ]; then
    export PLAYWRIGHT_JSON_OUTPUT_FILE=$STORY_RESULTS/$1.json
    set -- "$@" --reporter=list,json
  fi
  shift
  exec bash .claude/skills/steady-browser-test/browser-test.sh --no-deps "$@"
)
if grep -rqE --include='*.ts' "${id}_" prueba/tests/e2e/tests; then
  found=1
  echo "== Browser tests of $id"
  browser_tests free -g "${id}_" || status=1
fi
if [[ -z "$found" ]]; then
  echo "No test has ${id}_ in its name." >&2
  exit 1
fi
exit "$status"
