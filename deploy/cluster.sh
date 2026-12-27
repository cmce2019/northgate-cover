#!/usr/bin/env bash
# Creates or deletes a local kind cluster with the whole application. Must work with Bash 3.2 and any Docker.
# After an error or a stop, the same command finishes the work: each step asks Docker or the cluster what is there.
# Only delete deletes: create has no command that removes a node. The node says which checkout created it, and no file does.
# A step that changes the node runs to its end, also when the script is stopped, and holds the lock of the checkout until then.
# The files of one cluster are in .local/: kind-<name>.kubeconfig is its access, kind-<name>.log the output of the last step that
# runs to its end, and kind-<name>.id is empty. That one only tells `stop` of harness.json that there may be a cluster.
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
log=$root/.local/kind-$name.log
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
NO_DOCKER='Docker does not answer. Start it, or correct DOCKER_HOST, and run the command again.'
# Until the checks have ended.
nothing=' Nothing was changed.'
# What look_at_node found. The ID is empty when there is no node.
node_found='' node_state='' node_running='' node_port='' node_mounts=''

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

# The Docker of now for every step, also when another context becomes the active one meanwhile: delete would look there, find no
# node and end with 0. An address with certificates is left alone, because it needs more than the address.
keep_docker() {
  local address
  [ -z "${DOCKER_HOST:-}${DOCKER_CONTEXT:-}" ] || return 0
  address=$(docker context inspect --format '{{.Endpoints.docker.Host}}' 2>/dev/null) || return 0
  case $address in unix://* | ssh://*) export DOCKER_HOST="$address" ;; esac
}

# One command at a time in this checkout. The lock is on the folder of the checkout, which neither Git nor an editor replaces, as
# they do with a file. Every program that the script starts inherits it, so it lasts until the last one ends, and the system leaves
# none behind after a kill.
lock() {
  exec 9<"$root"
  perl -e 'use Fcntl ":flock"; $| = 1; open(my $f, "<&=", 9) or die;
    for my $try (0..60) {
      exit 0 if flock($f, LOCK_EX | LOCK_NB);
      print "Another create or delete of this checkout is still running. Waiting, at most 30 s.\n" if $try == 0;
      select(undef, undef, undef, 0.5) if $try < 60;
    } exit 1' ||
    fail "Another create or delete of this checkout is still running. Nothing was changed. Try again when it has ended."
}

# Sets node_found, and for a node its state, whether it runs, its port and its mounts.
look_at_node() {
  local facts port_field try
  for try in 1 2 3 4 5; do
    node_found=$(node_id) || fail "$NO_DOCKER$nothing"
    [ -n "$node_found" ] || return 0
    # It fails when the node went away since the question before, so ask again. The state comes only from here, and no error text decides.
    if facts=$(docker container inspect --format "$NODE_FACTS" "$node_found" 2>/dev/null); then
      read -r node_state node_running port_field node_mounts <<<"$facts"
      node_port=${port_field#port=}
      return 0
    fi
    sleep 1
  done
  fail "Docker does not describe the container $node.$nothing Run the same command again."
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
    fail "$NO_DOCKER$nothing"
  fi
  look_at_node
  # No message has a command that deletes a cluster of somebody: the README has it, after the words that it deletes the data.
  [ -z "$node_found" ] || is_ours || fail "A cluster named $name exists and this checkout did not create it. Nothing was changed. \
Use and delete it in the folder that created it. If that folder is gone: \"The folder that created the cluster is gone\" in deploy/README.md."
  [ "$command" = create ] || return 0
  # Only a person, a killed docker or a Docker that stopped can leave a node like this.
  case $node_state in removing | dead) fail "Docker is still removing the old cluster $name. Nothing was changed. Run the same command \
again. If it stays so, this cluster has to be deleted." ;; esac
  if [ -n "$node_found" ]; then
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

# Runs a program that changes the node to its end, whatever happens to this script: in a session of its own no Ctrl-C, closed
# terminal or kill of the script reaches it, and its output is a file, because a program can end when nobody reads it any more. It
# inherits the lock, so the next command waits until it has ended. A kind that was killed itself leaves a lock file, and the next
# one would fail. Our own lock proves that no other kind of this checkout runs.
undisturbed() {
  mkdir -p "$root/.local"
  rm -f "$access.lock"
  perl -e 'use POSIX "setsid"; setsid() != -1 or die "setsid: $!\n"; exec @ARGV or die "$ARGV[0]: $!\n"' "$@" >"$log" 2>&1
}

# Docker can go on creating or removing a node after the program that asked for it is gone. So this repeats until Docker has shown no
# node of ours for 5 s. It removes a container only by the ID whose mark it has just read. The 60 s only count while Docker shows one.
delete_node() {
  local until quiet=0
  until=$((SECONDS + 60))
  while [ "$quiet" -le 5 ]; do
    quiet=$((quiet + 1))
    if [ -n "$node_found" ] && is_ours; then
      [ "$SECONDS" -lt "$until" ] || fail "Docker still shows the container $node after 60 s: $(cat "$log")"
      quiet=0
      undisturbed docker rm --force --volumes "$node_found" || true
    fi
    sleep 1
    look_at_node
  done
}

delete() {
  local images dangling
  mkdir -p "$root/.local"
  delete_node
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
  rm -f "$access" "$access.lock" "$id_file" "$log"
}

# create keeps every node that is there: only delete removes one.
create_cluster() {
  local until image configuration answer
  mkdir -p "$root/.local"
  # It says that this checkout may have a cluster, from before kind starts until delete has ended. Nothing reads what is in it.
  : >"$id_file"
  if [ -z "$node_found" ]; then
    # First the download, which can need minutes and can be stopped. Then the node is made in less than a minute.
    image=$(sed -n 's/^ *image: //p' "$deploy/overlays/local/kind.yaml")
    docker image inspect "$image" >/dev/null 2>&1 || docker pull --quiet "$image" >/dev/null
    # A text that is complete before kind starts: Ctrl-C would end the sed of a pipe, and kind would make a node without a mark.
    configuration=$(sed -e "s/HOST_PORT/$port/" -e "s/CHECKOUT/$(checkout_hash)/" "$deploy/overlays/local/kind.yaml")
    echo "Creating the node. This step runs to its end, also after Ctrl-C."
    undisturbed kind create cluster --name "$name" --kubeconfig "$access" --config - <<<"$configuration" || fail "$(cat "$log")
kind could not create the cluster $name."
  elif ! answers "$port"; then
    # It is stopped, or its port was taken by a program that is gone now.
    undisturbed docker restart "$node_found" || fail "$(cat "$log")"
  fi
  # Each time: the file can be lost.
  undisturbed kind export kubeconfig --name "$name" --kubeconfig "$access" || fail "$(cat "$log")"
  chmod 600 "$access"
  # The node gets ready only with its network, which kind installs after the cluster answers. A half-made one never does.
  # Never `>/dev/null` around a function: Bash 3.2 runs a trap inside that redirection, and Ctrl-C then loses the last line of create.
  until=$((SECONDS + 120))
  until answer=$(kube wait --for=condition=Ready --timeout=5s "node/$node" 2>&1); do
    [ "$SECONDS" -lt "$until" ] || fail "$answer
The cluster $name does not get ready."
    sleep 2
  done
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
# request with a random address has to arrive in the log of our gateway. The login needs longer than the health: after a start,
# Kubernetes can say for some seconds that Keycloak is ready, which is its state from before.
wait_for_answer() {
  local mark log status login until others=0
  mark=cluster-check-$(random_password)
  until=$((SECONDS + 180))
  while [ "$SECONDS" -lt "$until" ]; do
    status=$(ask --write-out '%{http_code}' "$url/api/v1/health" || true)
    login=$(ask --write-out '%{http_code}' "$url/auth/realms/northgate/.well-known/openid-configuration" || true)
    if [ "$status $login" = '200 200' ]; then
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
keep_docker
lock
check
nothing=''
# The one place that prints the last line, after an error, Ctrl-C or the end of the program.
trap '[ -z "$unfinished" ] || echo "$unfinished" >&2' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
# In one block, which Bash reads completely before it starts: it reads a file while it runs, and an editor can write this one anew.
{
  "$command"
  unfinished=''
  exit 0
}
