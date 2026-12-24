#!/usr/bin/env bash
# All checks, or one part of them. Must work with Bash 3.2.
set -euo pipefail

usage() {
  echo "Usage: ./verify.sh [architecture|backend|frontend]" >&2
  exit 2
}

[ $# -le 1 ] || usage
# "all" is not an argument: it only stands for no argument.
part=all
if [ $# -eq 1 ]; then
  case $1 in architecture | backend | frontend) part=$1 ;; *) usage ;; esac
fi

root=$(cd "$(dirname "$0")" && pwd -P)

# The Java tests do not read the context of the Docker CLI, so with Colima or Docker Desktop they may not find Docker.
find_docker() {
  if [ -z "${DOCKER_HOST:-}" ]; then
    host=$(docker context inspect --format '{{.Endpoints.docker.Host}}' 2>/dev/null) || host=
    if [ -n "$host" ]; then export DOCKER_HOST=$host; fi
  fi
  # On a Mac Docker runs in a virtual machine, where the socket has its usual place.
  if [ "$(uname -s)" = Darwin ]; then
    export TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE=${TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE:-/var/run/docker.sock}
  fi
}

# npm ci only when the lock file is newer than what is installed, to keep the run fast.
install() {
  if [ ! node_modules/.package-lock.json -nt package-lock.json ]; then
    npm ci
  fi
}

# A clean build: the class of a removed file must not stay and hide or fake a broken rule.
architecture() (
  cd "$root/prueba/src/backend"
  ./mvnw -B -ntp clean test -Dgroups=architecture
)

# Format, bugs and size of the code, then all Java tests, then mutation testing of the domain. The checks of the code
# are not part of architecture(): a broken rule there must be reported with its ARC ID.
backend() (
  cd "$root/prueba/src/backend"
  ./mvnw -B -ntp -Pquality clean test org.pitest:pitest-maven:mutationCoverage
)

frontend() (
  cd "$root/prueba/src/frontend"
  install
  npm run api:check
  npm run format:check
  npm run lint
  # Before the tests: it finds a possibly null value, also in a file that nothing uses.
  npm run build
  npm test
)

# A copy of the application of its own, without data before and gone afterwards.
copy() {
  NORTHGATE_VERIFY=1 "$root/run.sh" "$@"
}

remove_copy() {
  status=$?
  if ! copy reset && [ "$status" -eq 0 ]; then
    status=1
  fi
  exit "$status"
}

browser() {
  (cd "$root/prueba/tests/e2e" && install && npx playwright install chromium)
  trap remove_copy EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
  copy reset
  copy
  (cd "$root/prueba/tests/e2e" && BASE_URL="http://localhost:$((18080 + ${HARNESS_SLOT:-0}))" npx playwright test)
}

find_docker
if [ "$part" = all ]; then
  architecture
  backend
  frontend
  browser
else
  "$part"
fi
