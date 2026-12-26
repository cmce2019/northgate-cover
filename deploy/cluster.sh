#!/usr/bin/env bash
# Creates or deletes a local kind cluster with the whole application. Must work with Bash 3.2 and any Docker.
# The files of one cluster are .local/kind-<name>.kubeconfig, its access, and .local/kind-<name>.id, the ID of its node.
set -euo pipefail

usage() {
  echo "Usage: deploy/cluster.sh create|delete <name>" >&2
  exit 2
}

[ $# -eq 2 ] || usage
command=$1
name=$2
case $command in create | delete) ;; *) usage ;; esac
[[ $name =~ ^[a-z0-9][a-z0-9-]*$ ]] || usage

deploy=$(cd "$(dirname "$0")" && pwd -P)
root=$(dirname "$deploy")
node=$name-control-plane
access=$root/.local/kind-$name.kubeconfig
id_file=$root/.local/kind-$name.id
# A cluster keeps the port that it got when it was created: kind cannot change it.
new_port=$((28080 + ${HARNESS_SLOT:-0}))

CHART=oci://ghcr.io/nginx/charts/nginx-gateway-fabric
CHART_DIGEST=sha256:d3d065faf571ca34f410de7857969ecbdfa0c129f0704dd99b2fd5b24747fcd3
IMAGES='api:prueba/src/backend keycloak:prueba/src/keycloak web:prueba/src/frontend'

fail() {
  echo "$1" >&2
  exit 1
}

# Names every program that is missing, before anything is changed.
require() {
  local program missing=''
  for program in "$@"; do
    command -v "$program" >/dev/null 2>&1 || missing="$missing $program"
  done
  [ -z "$missing" ] || fail "Missing programs:$missing . Install them and try again. Nothing was changed."
}

# The complete ID of the container of the node, or nothing.
node_id() {
  docker ps --all --quiet --no-trunc --filter "name=^/?$node\$"
}

# A cluster with this name that another checkout created, or that nobody can tell, is never touched.
require_ours() {
  local ours=''
  if [ -f "$id_file" ]; then ours=$(cat "$id_file"); fi
  [ "$ours" = "$1" ] || fail "A cluster named $name exists and this checkout did not create it, or a create was interrupted \
($id_file). Nothing was changed. Delete it where it was created, or with: kind delete cluster --name $name"
}

kube() {
  kubectl --kubeconfig "$access" --context "kind-$name" "$@"
}

ours() {
  kube --namespace northgate "$@"
}

random_password() {
  od -An -N24 -tx1 /dev/urandom | tr -d ' \n'
}

delete() {
  require docker
  local id images dangling
  id=$(node_id)
  if [ -n "$id" ]; then
    require_ours "$id"
    require kind
    kind delete cluster --name "$name" --kubeconfig "$access"
  fi
  images=$(docker images --filter "label=northgate.cluster=$name" --format '{{.Repository}}:{{.Tag}}' | grep -v '<none>' || true)
  if [ -n "$images" ]; then
    # shellcheck disable=SC2086 # one argument per image
    docker image rm --force $images >/dev/null
  fi
  # Images that lost their tag to a newer build of the same commit.
  dangling=$(docker images --quiet --filter "label=northgate.cluster=$name" --filter dangling=true)
  if [ -n "$dangling" ]; then
    # shellcheck disable=SC2086
    docker image rm --force $dangling >/dev/null
  fi
  rm -f "$access" "$id_file"
}

create_cluster() {
  mkdir -p "$root/.local"
  local id
  id=$(node_id)
  if [ -n "$id" ]; then
    require_ours "$id"
    return
  fi
  # A create that is killed from here on leaves this empty file, so delete fails and names the cluster.
  : >"$id_file"
  if ! sed "s/HOST_PORT/$new_port/" "$deploy/overlays/local/kind.yaml" |
    kind create cluster --name "$name" --kubeconfig "$access" --config -; then
    rm -f "$id_file"
    fail "kind could not create the cluster $name."
  fi
  node_id >"$id_file"
  if [ -f "$access" ]; then chmod 600 "$access"; fi
}

install_gateway() {
  kube apply --server-side --filename "$deploy/gateway/standard-install.yaml" >/dev/null
  kube wait --for=condition=Established --timeout=60s crd/gateways.gateway.networking.k8s.io crd/httproutes.gateway.networking.k8s.io >/dev/null
  helm --kubeconfig "$access" --kube-context "kind-$name" upgrade --install ngf "$CHART@$CHART_DIGEST" \
    --namespace nginx-gateway --create-namespace --values "$deploy/gateway/values.yaml" --wait --timeout 5m >/dev/null
}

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

# Only what is missing: a new password would not open the database that is there.
create_passwords_and_address() {
  local found
  found=$(ours get secret northgate-passwords --ignore-not-found --output name)
  if [ -z "$found" ]; then
    # Through standard input, never as an argument.
    printf 'apiVersion: v1\nkind: Secret\nmetadata:\n  name: northgate-passwords\nstringData:\n  DB_PASSWORD: "%s"\n  DB_APP_PASSWORD: "%s"\n  AGENT_A_PASSWORD: "%s"\n  AGENT_B_PASSWORD: "%s"\n' \
      "$(random_password)" "$(random_password)" "$(random_password)" "$(random_password)" | ours create --filename - >/dev/null
  fi
  found=$(ours get configmap northgate-address --ignore-not-found --output name)
  if [ -z "$found" ]; then
    ours create configmap northgate-address --from-literal="KC_HOSTNAME=$url/auth" --from-literal="NORTHGATE_URL=$url" \
      --from-literal="OIDC_ISSUER_URI=$url/auth/realms/northgate" >/dev/null
  fi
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

# A wrong snippet or route stops every later change of the gateway without a failed pod, so their conditions are read.
check_accepted() {
  local object condition path messages try state
  for object in gateway/northgate:Programmed httproute/api:Accepted httproute/login:Accepted httproute/web:Accepted \
    httproute/api:ResolvedRefs httproute/login:ResolvedRefs httproute/web:ResolvedRefs snippetspolicy/northgate:Accepted \
    snippetsfilter/api:Accepted snippetsfilter/keycloak:Accepted snippetsfilter/web:Accepted; do
    condition=${object#*:}
    object=${object%:*}
    case $object in
      gateway/*) path='.status' ;;
      httproute/*) path='.status.parents[*]' ;;
      snippetspolicy/*) path='.status.ancestors[*]' ;;
      *) path='.status.controllers[*]' ;;
    esac
    for try in $(seq 1 30); do
      state=$(ours get "$object" --output "jsonpath={$path.conditions[?(@.type==\"$condition\")].status}")
      [ "$state" != True ] || break
      sleep 2
    done
    if [ "$state" != True ]; then
      messages=$(ours get "$object" --output "jsonpath={$path.conditions[*].message}")
      fail "The gateway did not accept $object ($condition): $messages"
    fi
  done
}

start_application() {
  local workload
  apply_step application
  # The program of the gateway makes this Deployment some moments after the Gateway.
  ours wait --for=create --timeout=60s deployment/northgate-nginx >/dev/null
  for workload in deployment/api deployment/keycloak deployment/web deployment/northgate-nginx; do
    ours rollout status "$workload" --timeout=5m >/dev/null || fail "$workload did not become ready."
  done
  check_accepted
}

# The gateway says that it is ready some seconds before it answers.
wait_for_answer() {
  local try
  for try in $(seq 1 60); do
    if [ "$(curl --silent --max-time 5 --output /dev/null --write-out '%{http_code}' "$url/api/v1/health")" = 200 ]; then
      return
    fi
    sleep 1
  done
  fail "No answer 200 from $url/api/v1/health within 60 s."
}

create() {
  require docker kind kubectl helm git curl
  echo "Cluster $name..."
  create_cluster
  port=$(docker inspect --format '{{(index (index .HostConfig.PortBindings "30080/tcp") 0).HostPort}}' "$node")
  url=http://localhost:$port
  echo "Gateway..."
  install_gateway
  echo "Images..."
  build_images
  apply_step setup
  create_passwords_and_address
  echo "Database..."
  apply_step database
  ours rollout status statefulset/db --timeout=5m >/dev/null || fail "The database did not become ready."
  echo "Migrations..."
  run_migrations
  echo "Application..."
  start_application
  wait_for_answer
  echo "Northgate Cover: $url"
}

"$command"
