#!/usr/bin/env bash
# Starts, stops or deletes one copy of the application, adds demo data to it, or shows the passwords of its demo agents. Must work
# with Bash 3.2 and only Docker.
set -euo pipefail

usage() {
  echo "Usage: ./run.sh [demo|stop|reset|agents]" >&2
  exit 2
}

[[ $# -le 1 ]] || usage
command=${1:-start}
case $command in start | demo | stop | reset | agents) ;; *) usage ;; esac

root=$(cd "$(dirname "$0")" && pwd -P)
slot=${HARNESS_SLOT:-0}
# verify.sh sets NORTHGATE_VERIFY, to get a copy of its own next to the one a person uses.
verify=${NORTHGATE_VERIFY:+-verify}

if command -v sha256sum >/dev/null 2>&1; then
  hash=$(printf '%s' "$root" | sha256sum)
else
  hash=$(printf '%s' "$root" | shasum -a 256)
fi
checkout=${hash:0:6}

project=${COMPOSE_PROJECT_NAME:-northgate}$verify-$slot-$checkout
commit=$(git -C "$root" rev-parse --short HEAD 2>/dev/null) || commit=local
export IMAGE_TAG=$commit$verify-$slot-$checkout
if [[ -n "$verify" ]]; then
  export WEB_PORT=$((18080 + slot))
else
  export WEB_PORT=$((8080 + slot))
fi
passwords=$root/.local/$project.env

# From Compose 2.37.0 to 2.38.2 a build with Bake, the default there, has two faults: a start after a change of the code can
# run the code of the build before and still end with 0, and reset leaves the images. 2.39.0 corrected both. Up to 2.40.3
# the setting then only gives a warning, and from 5.0.0 Compose does not read it.
export COMPOSE_BAKE=false
# Where Docker stores images in containerd, as Docker 29 does, a build adds a description of itself with its time. With
# Compose up to 2.40.3 the same code then gets another image ID, so every start replaces the containers and ends the
# sessions. With 5.8.1 the containers stay.
export BUILDX_NO_DEFAULT_ATTESTATIONS=1

compose() {
  docker compose --project-name "$project" --file "$root/compose.yaml" "$@"
}

random_password() {
  od -An -N"${1:-24}" -tx1 /dev/urandom | tr -d ' \n'
}

# Empty without the file or without the line of this variable.
password_of() {
  local variable=$1
  if [[ -f "$passwords" ]]; then sed -n "s/^$variable=//p" "$passwords"; fi
}

start() {
  if [[ ! -f "$passwords" ]]; then
    if docker volume inspect "${project}_db-data" >/dev/null 2>&1; then
      echo "The database of this copy exists, but its password file $passwords does not." >&2
      echo "Nothing was deleted. ./run.sh reset deletes the data, then ./run.sh starts again." >&2
      exit 1
    fi
    mkdir -p "$root/.local"
    password=$(random_password)
    (umask 077 && echo "DB_PASSWORD=$password" >"$passwords")
  fi
  # The password of the user of the backend. A file from before that user has no line for it.
  if ! grep -q '^DB_APP_PASSWORD=' "$passwords"; then
    password=$(random_password)
    echo "DB_APP_PASSWORD=$password" >>"$passwords"
  fi
  # A person types the passwords of the demo agents, so they are shorter: 8 random bytes are 16 letters and numbers.
  for variable in AGENT_A_PASSWORD AGENT_B_PASSWORD; do
    if ! grep -q "^$variable=" "$passwords"; then
      password=$(random_password 8)
      echo "$variable=$password" >>"$passwords"
    fi
  done
  DB_PASSWORD=$(password_of DB_PASSWORD)
  DB_APP_PASSWORD=$(password_of DB_APP_PASSWORD)
  AGENT_A_PASSWORD=$(password_of AGENT_A_PASSWORD)
  AGENT_B_PASSWORD=$(password_of AGENT_B_PASSWORD)
  export DB_PASSWORD DB_APP_PASSWORD AGENT_A_PASSWORD AGENT_B_PASSWORD

  # Without a running API, web still remembers the instances it could not reach, and Compose restarts it only when it
  # replaces an API container. Stopped here, it starts again once both instances are healthy.
  if [[ -z "$(compose ps --quiet --status running api)" ]]; then
    compose stop web
  fi

  compose up --detach --build --remove-orphans --wait --wait-timeout 300
  echo "Log in as agent-a or agent-b. ./run.sh agents shows their passwords."
  echo "Northgate Cover: http://localhost:$WEB_PORT"
}

# A second start of the backend, in a container of its own that ends, with the database user and settings of api. It serves
# only itself, moves its own clock and creates the data through the API.
demo() {
  start
  if ! compose run --rm --no-deps --no-TTY --entrypoint java api -XX:MaxRAMPercentage=70 \
    -Dloader.main=com.northgate.app.DemoData -cp app.jar org.springframework.boot.loader.launch.PropertiesLauncher; then
    echo "The demo data is not complete. ./run.sh reset deletes the data of this copy, then ./run.sh demo tries again." >&2
    exit 1
  fi
}

reset() {
  compose down --volumes --remove-orphans
  # Every image built for this copy, also from earlier commits. The image of the database is shared and stays.
  images=$(docker image ls --filter "label=com.docker.compose.project=$project" \
    --format '{{if eq .Tag "<none>"}}{{.ID}}{{else}}{{.Repository}}:{{.Tag}}{{end}}')
  if [[ -n "$images" ]]; then
    # shellcheck disable=SC2086 # one argument per image
    docker image rm $images >/dev/null
  fi
  rm -f "$passwords"
}

# Only on request: what a start prints can be public, for example in CI.
agents() {
  agent_a=$(password_of AGENT_A_PASSWORD)
  agent_b=$(password_of AGENT_B_PASSWORD)
  if [[ -z "$agent_a" || -z "$agent_b" ]]; then
    echo "This copy has no passwords for its two agents yet. ./run.sh creates them and starts the application." >&2
    exit 1
  fi
  printf 'agent-a %s\nagent-b %s\n' "$agent_a" "$agent_b"
}

case $command in
  start) start ;;
  demo) demo ;;
  agents) agents ;;
  stop) compose stop ;;
  reset) reset ;;
esac
