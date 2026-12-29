#!/usr/bin/env bash
# Creates or deletes a local kind cluster with the whole application, or shows the passwords of its agents.
# Must work with Bash 3.2 and any Docker.
# After an error or a stop, the same command finishes the work: each step asks Docker or the cluster what is there.
# Only delete deletes: create has no command that removes a node. The node says which checkout created it, and no file does.
# What it shares with environment.sh, also the files that it writes: common.sh.
set -euo pipefail

usage() {
  echo "Usage: extras/deploy/cluster.sh create|delete|agents <name>" >&2
  echo "${1:-}Nothing was changed." >&2
  exit 2
}

[ $# -eq 2 ] || usage
command=$1
name=$2
case $command in create | delete | agents) ;; *) usage ;; esac
[[ $name =~ ^[a-z0-9][a-z0-9-]*$ ]] || usage

# The pwd of the system and not the one of Bash, which gives upper and lower case as somebody typed it, also on a Mac that ignores it.
deploy=$(cd "$(dirname "$0")" && /bin/pwd -P)
. "$deploy/common.sh"
# Before anybody is asked: the script would change the objects of Argo CD, or delete the data of an environment.
owner=$(environment_of "$name")
[ -z "$owner" ] || fail "The cluster $name belongs to the environment $owner: use extras/deploy/environment.sh. Nothing was changed."
script=extras/deploy/cluster.sh
target=$name
memory_mib=2500
# A cluster keeps the port that it got when it was created: kind cannot change it.
if [ "$command" = create ]; then
  port_with_slot 28080
fi
IMAGES='api:prueba/src/backend keycloak:prueba/src/keycloak web:prueba/src/frontend'

# Our three images, tagged with the commit and the name of the cluster, and put into the node.
build_images() {
  local image tag commit built=''
  commit=$(git -C "$root" rev-parse --short HEAD)
  tag=$commit-$name
  for image in $IMAGES; do
    docker build --quiet --label "northgate.cluster=$name" --tag "northgate-${image%%:*}:$tag" "$root/${image#*:}" >/dev/null
    built="$built northgate-${image%%:*}:$tag"
  done
  # shellcheck disable=SC2086
  kind load docker-image $built --name "$name"
  rendered=$(kube kustomize "$deploy/overlays/local" | sed -E "s#(image: northgate-(api|keycloak|web)):local\$#\\1:$tag#")
}

apply_step() {
  printf '%s\n' "$rendered" | kube apply --filename - --selector "northgate.dev/step=$1" >/dev/null
}

run_migrations() {
  local state='' try
  ours delete job migrations --ignore-not-found --wait >/dev/null
  apply_step migrations
  # Waiting only for Complete would hang when the job fails.
  for try in $(seq 1 180); do
    state=$(ours get job migrations --output 'jsonpath={.status.conditions[?(@.status=="True")].type}')
    case $state in
      *Failed*) break ;;
      *Complete*) return ;;
    esac
    sleep 2
  done
  fail "The job migrations failed. The API was not changed. Its log: kubectl --kubeconfig $access --context kind-$name \
--namespace northgate logs job/migrations"
}

# The list often names the reason, such as OOMKilled, Pending or ErrImagePull.
not_ready() {
  ours get pods >&2 || true
  fail "$1 did not become ready."
}

start_application() {
  local workload
  apply_step application
  # The program of the gateway makes this Deployment some moments after the Gateway.
  ours wait --for=create --timeout=60s deployment/northgate-nginx >/dev/null || not_ready deployment/northgate-nginx
  for workload in deployment/api deployment/keycloak deployment/web deployment/northgate-nginx; do
    ours rollout status "$workload" --timeout=5m >/dev/null || not_ready "$workload"
  done
  check_accepted
}

create() {
  echo "Cluster $name..."
  create_cluster
  echo "Gateway..."
  install_gateway
  echo "Images..."
  build_images
  apply_step setup
  create_passwords_and_address
  echo "Database..."
  apply_step database
  ours rollout status statefulset/db --timeout=5m >/dev/null || not_ready statefulset/db
  echo "Migrations..."
  run_migrations
  echo "Application..."
  start_application
  wait_for_answer
  say_address
}

case $command in
  create)
    require docker kind kubectl helm git curl perl
    unfinished="create did not finish. Correct the reason above and run it again: it goes on and keeps the data. If it fails \
again in the same way: extras/deploy/cluster.sh delete $name, and then create. That deletes the data."
    ;;
  delete)
    require docker git perl
    unfinished="delete did not finish. Correct the reason above and run it again: extras/deploy/cluster.sh delete $name"
    ;;
  agents)
    require docker kubectl git
    unfinished=''
    ;;
esac
keep_docker
# agents changes nothing, so it neither waits for a create or delete nor makes one wait.
[ "$command" = agents ] || lock
check
# In one block, which Bash reads completely before it starts: it reads a file while it runs, and an editor can write this one anew.
{
  run_command
  exit 0
}
