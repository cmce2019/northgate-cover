#!/usr/bin/env bash
# Creates or deletes a local kind cluster with the whole application. Must work with Bash 3.2 and any Docker.
# After an error or a stop, the same command finishes the work: each step asks Docker or the cluster what is there.
# The files of one cluster are .local/kind-<name>.kubeconfig, its access, and .local/kind-<name>.id, the ID of its node, or
# what a create or delete that did not end has left there.
set -euo pipefail

usage() {
  echo "Usage: deploy/cluster.sh create|delete <name>" >&2
  echo "${1:-}Nothing was changed." >&2
  exit 2
}

[ $# -eq 2 ] || usage
command=$1
name=$2
case $command in create | delete) ;; *) usage ;; esac
[[ $name =~ ^[a-z0-9][a-z0-9-]*$ ]] || usage

# The pwd of the system and not the one of Bash, which gives upper and lower case as somebody typed it, also on a Mac that ignores it.
deploy=$(cd "$(dirname "$0")" && /bin/pwd -P)
root=$(dirname "$deploy")
node=$name-control-plane
access=$root/.local/kind-$name.kubeconfig
id_file=$root/.local/kind-$name.id
# A cluster keeps the port that it got when it was created: kind cannot change it.
if [ "$command" = create ]; then
  slot=${HARNESS_SLOT:-0}
  # The text is checked before Bash calculates with it: 08 is 8, and a long number would overflow.
  [[ $slot =~ ^0*([0-9]{1,5})$ ]] && [ $((10#${BASH_REMATCH[1]})) -le 37455 ] ||
    usage "HARNESS_SLOT has to be a number from 0 to 37455. "
  new_port=$((28080 + 10#$slot))
fi

CHART=oci://ghcr.io/nginx/charts/nginx-gateway-fabric
CHART_DIGEST=sha256:d3d065faf571ca34f410de7857969ecbdfa0c129f0704dd99b2fd5b24747fcd3
IMAGES='api:prueba/src/backend keycloak:prueba/src/keycloak web:prueba/src/frontend'
# State, whether it runs, the port and the mounts of a node, in one question. port= stays empty for a node without that port.
NODE_FACTS='{{.State.Status}} {{.State.Running}} port={{range index .HostConfig.PortBindings "30080/tcp"}}{{.HostPort}}{{end}} {{range .Mounts}}{{.Destination}} {{end}}'
NO_DOCKER='Docker does not answer. Start it, or correct DOCKER_HOST, and run the command again. Nothing was changed.'
# What look_at_node found. The ID is empty when there is no node.
node_found='' node_running='' node_port='' node_mounts='' was_stopped=''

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

# lock, look_at_node, is_ours, ask, answers and check, and later forget_unfinished_releases, are the steps that the environments of E09 need too.

# One command at a time in this checkout. Every program that the script starts inherits the lock, so it lasts until the last one
# ends, and the system leaves none behind after a kill.
lock() {
  exec 9<"$deploy/overlays/local/kind.yaml"
  perl -e 'use Fcntl ":flock"; open(my $f, "<&=", 9) or die;
    for (1..20) { exit 0 if flock($f, LOCK_EX | LOCK_NB); select(undef, undef, undef, 0.5) } exit 1' ||
    fail "Another create or delete of this checkout is still running. Nothing was changed. Try again when it has ended."
}

# Docker goes on removing a node when the command that asked for it is gone, after Ctrl-C or a kill. So the only look at the node
# before anything changes waits until that has ended. It sets node_found, and for a node node_running, node_port and node_mounts.
look_at_node() {
  local start=$SECONDS facts state port_field is_told=''
  # The last line of the file is the ID of the node, unless a create or delete was stopped.
  if [ -f "$id_file" ] && ! [[ $(tail -n 1 "$id_file") =~ ^[0-9a-f]{64}$ ]]; then was_stopped=1; fi
  while true; do
    node_found=$(node_id) || fail "$NO_DOCKER"
    [ -n "$node_found" ] || return 0
    state=''
    # It fails when the node went away since the question before. The state comes only from here, and no error text decides.
    if facts=$(docker container inspect --format "$NODE_FACTS" "$node_found" 2>/dev/null); then
      read -r state node_running port_field node_mounts <<<"$facts"
      node_port=${port_field#port=}
      case $state in
        removing | dead) ;;
        # Some seconds pass before Docker says `removing`: after a stopped command, running does not yet mean that it stays.
        *) [ -n "$was_stopped" ] && [ $((SECONDS - start)) -lt 15 ] || return 0 ;;
      esac
    fi
    # By the clock and not by the tries: one inspect can block for more than 6 s.
    [ $((SECONDS - start)) -lt 60 ] || break
    [ -n "$is_told" ] || echo "Docker may still be removing the old cluster $name. Waiting, at most 60 s."
    is_told=1
    sleep 1
  done
  [ -n "$state" ] || fail "Docker does not describe the container $node. Nothing was changed. Run the same command again."
  fail "Docker still shows the old container $node as $state after 60 s. Nothing was changed. Run the same command again. \
If it stays: docker rm --force --volumes $node"
}

# The node says which checkout created it, from the moment it exists, also after a kill or without .local/. Docker gives the mounts
# in any order.
is_ours() {
  case " $node_mounts " in *" /northgate-checkout-$(checkout_hash) "*) ;; *) return 1 ;; esac
}

checkout_hash() {
  printf '%s' "$root" | git hash-object --stdin
}

# A curl to this machine, which never goes through the proxy of the person and never waits for ever.
ask() {
  curl --noproxy '*' --silent --max-time 5 --output /dev/null "$@"
}

# Whether any program has the port, at 127.0.0.1 or at ::1. curl ends with 7 only when both refuse.
answers() {
  local code=0
  ask "http://localhost:$1/" || code=$?
  [ "$code" -ne 7 ]
}

require_free_port() {
  ! answers "$1" || fail "Another program uses the port $1 of this machine. Nothing was changed. Stop it, or choose another port \
with HARNESS_SLOT if there is no cluster yet. To see it: lsof -nP -iTCP:$1 -sTCP:LISTEN"
}

# Everything that can refuse, before anything is changed. For create it also sets port and url.
check() {
  local memory
  # This also asks whether Docker answers. Some versions of Docker say 0 and no error when it does not.
  if ! memory=$(docker info --format '{{.MemTotal}}') || [ "$memory" = 0 ]; then
    fail "$NO_DOCKER"
  fi
  look_at_node
  # No message has a command that deletes a cluster of somebody: the README has it, after the words that it deletes the data.
  [ -z "$node_found" ] || is_ours || fail "A cluster named $name exists and this checkout did not create it. Nothing was changed. \
Use and delete it in the folder that created it. If that folder is gone: \"The folder that created the cluster is gone\" in deploy/README.md."
  if [ "$command" = delete ]; then
    # Without a node, delete needs only Docker.
    [ -z "$node_found" ] || require kind
  elif [ -n "$node_found" ]; then
    port=$node_port
    # A node that runs has the port itself: only the last step of create can tell who answers.
    [ "$node_running" = true ] || require_free_port "$port"
    url=http://localhost:$port
  else
    port=$new_port
    url=http://localhost:$port
    require_free_port "$port"
    [ "$memory" -ge $((2500 * 1024 * 1024)) ] ||
      fail "Docker has less than 2,500 MiB of memory, which the cluster needs. Give it more. Nothing was changed."
  fi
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

# A kind that was killed leaves a lock file beside the access file, and the next one then fails. Our own lock proves that no other
# kind of this checkout runs. Every kind of this script starts here, after the checks, so a refused command leaves the file.
run_kind() {
  rm -f "$access.lock"
  kind "$@"
}

# The line makes the next command wait for Docker, if this one is stopped. It is added, so what the file said stays.
delete_cluster() {
  mkdir -p "$root/.local"
  echo deleting >>"$id_file"
  run_kind delete cluster --name "$name" --kubeconfig "$access"
}

delete() {
  local images dangling
  if [ -n "$node_found" ]; then delete_cluster; fi
  images=$(docker images --filter "label=northgate.cluster=$name" --format '{{.Repository}}:{{.Tag}}')
  images=$(printf '%s\n' "$images" | grep -v '<none>' || true)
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
  rm -f "$access" "$access.lock" "$id_file" "$id_file.new"
}

# Whether the node is the one of a kind that never ended: the file and the node have the same try. Such a node has no data.
is_unfinished() {
  local try=''
  [ ! -f "$id_file" ] || try=$(sed -n 's/^unfinished \([0-9a-f]\{1,\}\)$/\1/p' "$id_file")
  [ -n "$try" ] || return 1
  case " $node_mounts " in *" /northgate-try-$try "*) ;; *) return 1 ;; esac
}

# Each kind create gets a new try. Before it starts, the file says `unfinished <try>`, and kind gives the node the same try.
new_cluster() {
  local owner try made until=''
  owner=$(checkout_hash)
  while true; do
    try=$(random_password)
    printf 'unfinished %s\n' "$try" >"$id_file"
    if sed -e "s/HOST_PORT/$port/" -e "s/CHECKOUT/$owner/" -e "s/TRY/$try/" "$deploy/overlays/local/kind.yaml" |
      run_kind create cluster --name "$name" --kubeconfig "$access" --config -; then
      return
    fi
    # The file stays while a node is there, or while Docker cannot say.
    if ! made=$(node_id) || [ -n "$made" ]; then break; fi
    # Just after a removal Docker may show no node and still refuse its name. That was read in the source of Docker 28.5.2 and
    # never seen. So only after a stopped command, kind is tried again, for 30 s from its first failure.
    if [ -n "$was_stopped" ]; then
      [ -n "$until" ] || until=$((SECONDS + 30))
      if [ "$SECONDS" -lt "$until" ]; then
        sleep 5
        continue
      fi
    fi
    rm -f "$id_file"
    break
  done
  fail "kind could not create the cluster $name."
}

# The ID of the node replaces the try in the file when the cluster answers, before anything makes data. create deletes a node only
# when the file and the node have the same try. In every other case it keeps it.
create_cluster() {
  local until
  mkdir -p "$root/.local"
  if [ -n "$node_found" ] && is_unfinished; then
    echo "An earlier create was stopped before the cluster $name was complete. It has no data, so it is deleted and created again."
    delete_cluster
    node_found=''
  fi
  if [ -z "$node_found" ]; then
    new_cluster
  elif ! answers "$port"; then
    # It is stopped, or its port was taken by a program that is gone now.
    docker restart "$node" >/dev/null
  fi
  # Each time: the file can be lost.
  run_kind export kubeconfig --quiet --name "$name" --kubeconfig "$access"
  chmod 600 "$access"
  until=$((SECONDS + 120))
  until kube get --raw /readyz --request-timeout=5s >/dev/null 2>&1; do
    [ "$SECONDS" -lt "$until" ] || fail "The cluster $name does not answer."
    sleep 2
  done
  [ -n "$node_found" ] || node_found=$(node_id)
  # Moved into place: a kill never leaves the file of a cluster with data empty.
  printf '%s\n' "$node_found" >"$id_file.new"
  mv "$id_file.new" "$id_file"
}

# A helm that was killed leaves a note of its unfinished try in the namespace of its release, and then refuses for ever. The lock
# proves that none runs.
forget_unfinished_releases() {
  kube --namespace "$1" delete secret --selector 'owner=helm,status in (pending-install,pending-upgrade,pending-rollback)' >/dev/null
}

install_gateway() {
  kube apply --server-side --filename "$deploy/gateway/standard-install.yaml" >/dev/null
  kube wait --for=condition=Established --timeout=60s crd/gateways.gateway.networking.k8s.io crd/httproutes.gateway.networking.k8s.io >/dev/null
  forget_unfinished_releases nginx-gateway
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
  run_kind load docker-image $built --name "$name"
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

# The gateway says that it is ready some seconds before it answers. Another program at this address can answer 200 too, so a
# request with a random address has to arrive in the log of our gateway.
wait_for_answer() {
  local mark log status until others=0
  mark=cluster-check-$(random_password)
  until=$((SECONDS + 60))
  while [ "$SECONDS" -lt "$until" ]; do
    status=$(ask --write-out '%{http_code}' "$url/api/v1/health" || true)
    if [ "$status" = 200 ]; then
      ask "$url/api/v1/$mark" || true
      if log=$(ours logs --selector gateway.networking.k8s.io/gateway-name=northgate --container nginx --tail=-1 --since=2m); then
        case $log in *"$mark"*) return ;; esac
        # The log is some moments behind.
        others=$((others + 1))
        [ "$others" -lt 10 ] || break
      fi
    fi
    sleep 1
  done
  fail "Our application does not answer at $url. If another program uses the port $port, stop it. To see it: \
lsof -nP -iTCP:$port -sTCP:LISTEN"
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
  echo "Northgate Cover: $url"
}

case $command in
  create)
    require docker kind kubectl helm git curl perl
    unfinished="create did not finish. Correct the reason above and run it again: it goes on and keeps the data. If it fails \
again in the same way: deploy/cluster.sh delete $name, and then create. That deletes the data."
    ;;
  delete)
    require docker git perl
    unfinished="delete did not finish. Correct the reason above and run it again: deploy/cluster.sh delete $name"
    ;;
esac
lock
check
# The one place that prints the last line, after an error, Ctrl-C or the end of the program.
trap '[ -z "$unfinished" ] || echo "$unfinished" >&2' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
"$command"
unfinished=''
