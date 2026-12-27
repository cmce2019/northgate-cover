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
# The folder where a complete run leaves the images that it tested (E08). Empty: nothing is saved.
images=${NORTHGATE_IMAGES:-}
# The folder inside it where the images are saved first.
unfinished=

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

# The three files of the images and nothing else: a person can give any folder.
delete_images() {
  rm -f -- "$1/northgate-api.tar" "$1/northgate-web.tar" "$1/northgate-keycloak.tar"
}

# The image of each running container of the copy, so it is the one that the browser tests used.
save_images() {
  unfinished=$(mktemp -d "$images/unfinished.XXXXXX")
  web=$(docker ps --quiet --filter "publish=$1")
  project=$(docker inspect --format '{{index .Config.Labels "com.docker.compose.project"}}' "$web")
  for name in api web keycloak; do
    container=$(docker ps --quiet --filter "label=com.docker.compose.project=$project" \
      --filter "label=com.docker.compose.service=$name" | head -n 1)
    image=$(docker inspect --format '{{.Image}}' "$container")
    # The same tag for every copy, because CI needs a name that it knows. run.sh reset removes it.
    docker tag "$image" "northgate-$name:tested"
    docker save --output "$unfinished/northgate-$name.tar" "northgate-$name:tested"
  done
}

# All three get their final name, or none of them is there.
keep_images() {
  for name in api web keycloak; do
    mv -- "$unfinished/northgate-$name.tar" "$images/northgate-$name.tar" || {
      delete_images "$images"
      return 1
    }
  done
}

remove_copy() {
  status=$?
  if ! copy reset && [ "$status" -eq 0 ]; then
    status=1
  fi
  if [ -n "$unfinished" ]; then
    # Only now: until the copy is gone, this script can still fail.
    if [ "$status" -eq 0 ]; then keep_images || status=1; fi
    delete_images "$unfinished"
    rmdir -- "$unfinished" || status=1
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
  port=$((18080 + ${HARNESS_SLOT:-0}))
  (cd "$root/prueba/tests/e2e" && BASE_URL="http://localhost:$port" npx playwright test)
  if [ -n "$images" ]; then save_images "$port"; fi
}

find_docker
if [ "$part" = all ]; then
  # Before the first check: a failed run leaves no image of an earlier one, and a wrong folder fails now.
  if [ -n "$images" ]; then
    mkdir -p -- "$images"
    delete_images "$images"
  fi
  architecture
  backend
  frontend
  browser
else
  "$part"
fi
