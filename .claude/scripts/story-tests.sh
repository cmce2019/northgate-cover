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
# The files with a test of the story, as "serial <file>" or "free <file>". Playwright lists them: helpers also declare tests.
# --no-deps: on Linux the tests of the pages start all files of one-file-at-a-time after them, also the ones of other stories.
# In the project one-file-at-a-time each test goes on with the copy of the test before it, so such a file only runs complete.
files_of_story() (
  cd prueba/tests/e2e
  [[ node_modules/.package-lock.json -nt package-lock.json ]] || npm ci >&2
  BASE_URL=http://localhost npx playwright test --no-deps --list --reporter=json -g "${id}_" | node -e '
    const {suites, errors} = JSON.parse(require("fs").readFileSync(0, "utf8"));
    const wrong = errors.filter(({message}) => !message.includes("No tests found"));
    if (wrong.length) { console.error(wrong.map(({message}) => message).join("\n")); process.exit(1); }
    const projects = (suite) => [...(suite.specs ?? []).flatMap(({tests}) => tests.map((test) => test.projectName)),
      ...(suite.suites ?? []).flatMap(projects)];
    for (const suite of suites) {
      console.log(projects(suite).includes("one-file-at-a-time") ? "serial" : "free", `tests/${suite.file}`);
    }'
)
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
  list=$(files_of_story || true)
  [[ -n "$list" ]] || { echo "Playwright cannot list the browser tests of $id." >&2; exit 1; }
  found=1
  # shellcheck disable=SC2207 # no file name of a test has a space
  serial=($(sed -n 's/^serial //p' <<<"$list")) free=($(sed -n 's/^free //p' <<<"$list"))
  if [ ${#free[@]} -gt 0 ]; then
    echo "== Browser tests of $id: ${free[*]}"
    browser_tests free "${free[@]}" -g "${id}_" || status=1
  fi
  if [[ ${#serial[@]} -gt 0 ]]; then
    echo "== Complete files with browser tests of $id: ${serial[*]}"
    browser_tests serial "${serial[@]}" || status=1
  fi
fi
if [[ -z "$found" ]]; then
  echo "No test has ${id}_ in its name." >&2
  exit 1
fi
exit "$status"
