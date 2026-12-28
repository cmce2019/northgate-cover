#!/usr/bin/env bash
# Measures this checkout under load, in a temporary copy that it deletes at the end. Must work with Bash 3.2.
# Usage: load.sh [users] [policies]
set -euo pipefail

users=${1:-50} rows=${2:-100000}
case "$users$rows" in *[!0-9]*) echo "Usage: load.sh [users] [policies]" >&2; exit 2 ;; *) ;; esac
K6=grafana/k6@sha256:3d8e5c7f1d53ec59408c2ffbd9943602a0985ffcbd4a2430ec00f3ffca89796e
here=$(cd "$(dirname "$0")" && pwd -P)
root=$(git -C "$here" rev-parse --show-toplevel)
# The copy of a person and those of verify.sh stay as they are. Their tests use slot + 100 to + 300.
export COMPOSE_PROJECT_NAME=northgate-load HARNESS_SLOT=$((${HARNESS_SLOT:-0} + 400))
unset NORTHGATE_VERIFY

reset() { "$root/run.sh" reset >/dev/null 2>&1 || echo "The copy northgate-load was not deleted." >&2; }
trap reset EXIT
reset
"$root/run.sh" >/dev/null 2>&1 || { echo "The copy did not start. Use the skill troubleshoot-app." >&2; exit 1; }

service() {
  local name=$1
  docker ps --quiet --filter "label=com.docker.compose.service=$name" \
    --filter "label=com.docker.compose.project.config_files=$root/compose.yaml" --filter "name=northgate-load-$HARNESS_SLOT-"
}
db=$(service db)
# Limits, so that other work on the same machine goes on, and two runs can be compared.
docker update --cpus 1 "$db" >/dev/null
for api in $(service api); do docker update --cpus 0.75 "$api" >/dev/null; done
network=$(docker inspect --format '{{range $name, $_ := .NetworkSettings.Networks}}{{$name}}{{end}}' "$db")

sql() { docker exec -i "$db" psql -qtA -F ': ' -v ON_ERROR_STOP=1 -v rows="$rows" -U northgate -d northgate; }
# One login for each part: a token lasts 5 minutes. It goes from variable to variable, never into an argument or a file.
password=$("$root/run.sh" agents | sed -n 's/^agent-a //p')
load() {
  local kind=$1 people=$2 time=$3
  AGENT_PASSWORD=$password node "$root/.claude/skills/test-login/as-agent.mjs" "http://localhost:$((8080 + HARNESS_SLOT))" agent-a run \
    docker run --rm -i --cpus 0.75 --network "$network" -e TOKEN -e M="$kind" -e VUS="$people" -e D="$time" "$K6" \
    run --quiet --log-output=none --no-usage-report - <"$here/load.js"
}

sql <"$here/seed.sql" >/dev/null
echo "$rows policies, database 1 CPU, each API 0.75 CPU"
load reads 10 6s >/dev/null # warm up
load reads "$users" 12s
load saves 30 8s
load fight 100 8s
load mixed $((users * 6)) 12s
echo "== stored data, each must be 0"
sql <"$here/check.sql"
