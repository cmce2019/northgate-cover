#!/usr/bin/env bash
# Runs some browser tests against a copy of the application of its own. Must work with Bash 3.2.
set -euo pipefail

usage() {
  cat >&2 <<'TEXT'
Usage: browser-test.sh [--keep] [--repeat N] [--busy] [file or folder of tests/]... [options of playwright test]
  --keep      leave the copy running, so that the next run starts sooner. The next run without it removes the copy
  --repeat N  run every test N times
  --busy      give the containers of the copy half a CPU each, as on a machine with a lot of work
TEXT
  exit 2
}

keep=
busy=
repeat=
while [[ $# -gt 0 ]]; do
  case $1 in
    --keep) keep=1 ;;
    --busy) busy=1 ;;
    --repeat)
      [[ $# -gt 1 ]] || usage
      shift
      case $1 in '' | *[!0-9]* | 0) usage ;; *) ;; esac
      repeat=$1
      ;;
    *) break ;;
  esac
  shift
done
[[ $# -gt 0 ]] || usage

root=$(git rev-parse --show-toplevel)
port=$((18080 + ${HARNESS_SLOT:-0}))
kept=$root/.local/browser-test.kept

containers() {
  docker ps --all --quiet --filter "label=com.docker.compose.project.config_files=$root/compose.yaml" --filter "name=-verify-" "$@"
}

# verify.sh uses the same copy, and each of the two would delete the one of the other.
if [[ -n "$(containers)" ]] && [[ ! -f "$kept" ]]; then
  echo "The copy for checks of this checkout exists already. Is ./verify.sh running? Nothing was started or deleted." >&2
  echo "If nothing uses it: NORTHGATE_VERIFY=1 ./run.sh reset" >&2
  exit 1
fi

finish() {
  status=$?
  if [[ -n "$keep" ]] && [[ -z "$busy" ]]; then
    echo "The copy still runs: http://localhost:$port. Remove it before ./verify.sh: NORTHGATE_VERIFY=1 ./run.sh reset"
  else
    rm -f "$kept"
    NORTHGATE_VERIFY=1 "$root/run.sh" reset || status=1
  fi
  exit "$status"
}

cd "$root/prueba/tests/e2e"
[[ node_modules/.package-lock.json -nt package-lock.json ]] || npm ci
npx playwright install chromium

trap finish EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
mkdir -p "$root/.local"
touch "$kept"
NORTHGATE_VERIFY=1 "$root/run.sh"
if [[ -n "$busy" ]]; then
  # Only this copy gets slower, not the other stories on this machine.
  # shellcheck disable=SC2046 # one argument per container
  docker update --cpus 0.5 $(containers) >/dev/null
fi
BASE_URL="http://localhost:$port" npx playwright test ${repeat:+"--repeat-each=$repeat"} "$@"
