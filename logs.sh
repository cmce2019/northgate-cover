#!/usr/bin/env bash
# Copies the console output of every API instance into logs/applog.txt: of the local copy, or with dev of development in
# kind. Only reads: it never starts, stops or changes a container or a cluster. Must work with Bash 3.2.
set -euo pipefail

if [[ $# -gt 1 || ($# -eq 1 && $1 != dev) ]]; then
  echo "Usage: ./logs.sh [dev]" >&2
  exit 2
fi
target=${1:-local}

root=$(cd "$(dirname "$0")" && pwd -P)
cd "$root"
access=.local/kind-northgate-dev.kubeconfig

fail() {
  echo "$1" >&2
  exit 1
}

kube() {
  kubectl --kubeconfig "$access" --context kind-northgate-dev --namespace northgate "$@"
}

# The containers or the pods to read. When docker or kubectl fails, its own error text says why.
instances=()
if [[ $target == local ]]; then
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
else
  [[ -f $access ]] || fail "$access is missing. extras/deploy/environment.sh create dev creates development."
  found=$(kube get pods --selector app.kubernetes.io/name=api --request-timeout=20s \
    --output 'jsonpath={range .items[*]}{.metadata.name}{" "}{.status.containerStatuses[?(@.name=="api")].containerID}{"\n"}{end}') || exit 1
  [[ -n $found ]] || fail "There is no pod of the API. extras/deploy/environment.sh create dev creates them."
  # A pod whose container has never started has no containerID, and no log.
  while read -r pod id; do
    if [[ -n $id ]]; then
      instances+=("$pod")
    else
      echo "Left out, its container has not started yet: $pod" >&2
    fi
  done <<<"$found"
  [[ ${#instances[@]} -gt 0 ]] || fail "No pod of the API has started yet. Try again in a moment."
fi

# The new file is written beside the older one, for its owner only, and takes its place when it is complete.
umask 077
mkdir -p logs
new=$(mktemp logs/applog.txt.XXXXXX)
trap 'rm -f "$new"' EXIT
# Also when docker or kubectl gets Ctrl-C and still ends with 0.
trap 'exit 130' INT

for instance in "${instances[@]}"; do
  if [[ $target == local ]]; then
    # 2>&1 takes both outputs of the container, and with them the error text of Docker: show the end of what arrived.
    docker logs "$instance" >>"$new" 2>&1 || {
      tail -n 3 "$new" >&2
      exit 1
    }
  else
    # By name: with a selector kubectl gives only the last 10 lines of each pod.
    kube logs "$instance" --container api >>"$new" || exit 1
  fi
  # A last line without its end would get the first line of the next instance.
  [[ -z $(tail -c 1 "$new") ]] || echo >>"$new"
done

mv -f "$new" logs/applog.txt
echo "logs/applog.txt has the output of the API. Instances read: ${#instances[@]}"
