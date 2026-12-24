#!/usr/bin/env bash
# Starts, stops or deletes one copy of the application. Must work with Bash 3.2 and only Docker.
set -euo pipefail

usage() {
  echo "Usage: ./run.sh [stop|reset]" >&2
  exit 2
}

[ $# -le 1 ] || usage
command=${1:-start}
case $command in start | stop | reset) ;; *) usage ;; esac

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
if [ -n "$verify" ]; then
  export WEB_PORT=$((18080 + slot))
else
  export WEB_PORT=$((8080 + slot))
fi
passwords=$root/.local/$project.env

compose() {
  docker compose --project-name "$project" --file "$root/compose.yaml" "$@"
}

random_password() {
  od -An -N24 -tx1 /dev/urandom | tr -d ' \n'
}

start() {
  if [ ! -f "$passwords" ]; then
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
  DB_PASSWORD=$(sed -n 's/^DB_PASSWORD=//p' "$passwords")
  DB_APP_PASSWORD=$(sed -n 's/^DB_APP_PASSWORD=//p' "$passwords")
  export DB_PASSWORD DB_APP_PASSWORD

  # Without a running API, web still remembers the instances it could not reach, and Compose restarts it only when it
  # replaces an API container. Stopped here, it starts again once both instances are healthy.
  if [ -z "$(compose ps --quiet --status running api)" ]; then
    compose stop web
  fi

  compose up --detach --build --remove-orphans --wait --wait-timeout 300
  echo "Northgate Cover: http://localhost:$WEB_PORT"
}

reset() {
  compose down --volumes --remove-orphans
  # Every image built for this copy, also from earlier commits. The image of the database is shared and stays.
  images=$(docker image ls --filter "label=com.docker.compose.project=$project" \
    --format '{{if eq .Tag "<none>"}}{{.ID}}{{else}}{{.Repository}}:{{.Tag}}{{end}}')
  if [ -n "$images" ]; then
    # shellcheck disable=SC2086 # one argument per image
    docker image rm $images >/dev/null
  fi
  rm -f "$passwords"
}

case $command in
  start) start ;;
  stop) compose stop ;;
  reset) reset ;;
esac
