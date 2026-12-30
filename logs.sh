#!/usr/bin/env bash
# Copies the console output of every API instance of the local copy into logs/applog.txt. Only reads: it never starts, stops
# or changes a container. Must work with Bash 3.2.
set -euo pipefail

if [[ $# -gt 0 ]]; then
  echo "Usage: ./logs.sh" >&2
  exit 2
fi

root=$(cd "$(dirname "$0")" && pwd -P)
cd "$root"

fail() {
  echo "$1" >&2
  exit 1
}

# The containers to read. When docker fails, its own error text says why.
instances=()
found=$(docker ps --all --no-trunc --filter "label=com.docker.compose.project.working_dir=$root" \
  --filter label=com.docker.compose.service=api --filter label=com.docker.compose.oneoff=False \
  --format '{{.ID}} {{.Label "com.docker.compose.project"}}') || exit 1
# Only the copy of this slot. run.sh ends its project with -<slot>-<checkout>, with -verify before them for verify.sh.
while read -r id project; do
  if [[ $project =~ (-verify)?-${HARNESS_SLOT:-0}-[[:alnum:]]{6}$ && ${BASH_REMATCH[1]} == "${NORTHGATE_VERIFY:+-verify}" ]]; then
    instances+=("$id")
  fi
done <<<"$found"
[[ ${#instances[@]} -gt 0 ]] || fail "There is no container of the API of this copy. ./run.sh creates and starts them."

# The new file is written beside the older one, for its owner only, and takes its place when it is complete.
umask 077
mkdir -p logs
new=$(mktemp logs/applog.txt.XXXXXX)
trap 'rm -f "$new"' EXIT
# Also when docker gets Ctrl-C and still ends with 0.
trap 'exit 130' INT

for instance in "${instances[@]}"; do
  # 2>&1 takes both outputs of the container, and with them the error text of Docker: show the end of what arrived.
  docker logs "$instance" >>"$new" 2>&1 || {
    tail -n 3 "$new" >&2
    exit 1
  }
  # A last line without its end would get the first line of the next instance.
  [[ -z $(tail -c 1 "$new") ]] || echo >>"$new"
done

mv -f "$new" logs/applog.txt
echo "logs/applog.txt has the output of the API. Instances read: ${#instances[@]}"
