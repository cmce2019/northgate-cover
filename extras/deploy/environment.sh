#!/usr/bin/env bash
# Creates or deletes an environment, or shows the passwords of its agents. An environment is a local kind cluster in which
# Argo CD runs the version that the branch deployed/<environment> names. Must work with Bash 3.2 and any Docker.
# After an error or a stop, the same command finishes the work, and only delete deletes.
# What it shares with cluster.sh: common.sh.
set -euo pipefail

usage() {
  echo "Usage: extras/deploy/environment.sh create|delete|agents <environment> [--cluster <name>] [--repository <address>]" >&2
  echo "${1:-}Nothing was changed." >&2
  exit 2
}

[ $# -ge 2 ] || usage
command=$1
environment=$2
shift 2
case $command in create | delete | agents) ;; *) usage ;; esac
# An environment has a port here and a file in argocd/. The two words are for the message when its branch is not there yet:
# what is missing, and the branch whose green run writes it.
case $environment in
  prod) port_base=28280 missing=release source_branch=release ;;
  dev) port_base=28180 missing=version source_branch=main ;;
  *) usage ;;
esac
name=northgate-$environment
# The words of this environment in a command that a message names. --repository is never one of them: only create asks Git.
target=$environment
repository=''
while [ $# -gt 0 ]; do
  [ $# -ge 2 ] && [ -n "$2" ] || usage
  case $1 in
    --cluster)
      name=$2
      target="$environment --cluster $name"
      ;;
    --repository) repository=$2 ;;
    *) usage ;;
  esac
  shift 2
done
[[ $name =~ ^[a-z0-9][a-z0-9-]*$ ]] || usage
# The characters of an address. It goes into a YAML file, and it never has a user or a password.
ADDRESS_FORM='^https?://[A-Za-z0-9._~:/%+-]+$'
[ -z "$repository" ] || [[ $repository =~ $ADDRESS_FORM ]] || usage

# The pwd of the system and not the one of Bash, which gives upper and lower case as somebody typed it, also on a Mac that ignores it.
deploy=$(cd "$(dirname "$0")" && /bin/pwd -P)
. "$deploy/common.sh"
# Before anybody is asked: the other environment would follow the branch of this one, or lose its data.
owner=$(environment_of "$name")
[ -z "$owner" ] || [ "$owner" = "$environment" ] ||
  fail "The cluster $name belongs to the environment $owner, not to $environment. Nothing was changed."
script=extras/deploy/environment.sh
# For a new cluster. The programs of the node need it, with Argo CD.
memory_mib=3200
# A cluster with another name is not the one of the environment, so it gets the port of cluster.sh.
[ "$name" = "northgate-$environment" ] || port_base=28080
if [ "$command" = create ]; then
  port_with_slot "$port_base"
fi

branch=deployed/$environment
application_file=$deploy/argocd/$environment.yaml
ARGOCD_CHART=oci://ghcr.io/argoproj/argo-helm/argo-cd
ARGOCD_DIGEST=sha256:2709b205f2cc5c2e9e013e2c7bb47b6ae295978e4a2bbcd02778862ecbdcaca3

# The address at which Argo CD, which has no login, reads the repository of origin: over https, without a user and a token.
# The port of ssh:// says nothing about https. No message has the text of origin, which can have a token.
address_of_origin() {
  local origin
  origin=$(git -C "$root" remote get-url origin 2>/dev/null) || origin=''
  if [[ $origin =~ ^https://([^/]*@)?([^/@]+)/(.+)$ ]]; then
    repository=https://${BASH_REMATCH[2]}/${BASH_REMATCH[3]}
  elif [[ $origin =~ ^ssh://([^/]*@)?([^/@:]+)(:[0-9]+)?/(.+)$ ]]; then
    repository=https://${BASH_REMATCH[2]}/${BASH_REMATCH[4]}
  elif [[ $origin =~ ^git@([^/:]+):/*(.+)$ ]]; then
    repository=https://${BASH_REMATCH[1]}/${BASH_REMATCH[2]}
  fi
  [[ $repository =~ $ADDRESS_FORM ]] || fail "Argo CD reads the repository over https, and origin of this checkout is missing or has \
no such address. Name it with --repository <address>. Nothing was changed."
}

# Asks for the branch as Argo CD does: without any login, proxy or certificate of this machine.
require_release() {
  local answer code=0
  # env -i and a list of what passes, because a list of what is taken away misses a way to bring a login. HOME, so that no
  # .netrc is read. From /, so that no configuration of a repository counts either. The two http.lowSpeed end the question to a
  # server that never answers it.
  echo "Branch $branch at $repository..."
  answer=$(cd / && env -i PATH="$PATH" HOME=/dev/null GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0 \
    git -c credential.helper= -c http.lowSpeedLimit=1 -c http.lowSpeedTime=10 \
    ls-remote --exit-code "$repository" "refs/heads/$branch" 2>&1) || code=$?
  case $code in
    0) ;;
    2) fail "There is no $missing yet: $repository has no branch $branch. The job deploy of a green run of $source_branch writes it. \
Nothing was changed." ;;
    *) fail "$answer
Git at $repository did not answer, or it needs a login. Argo CD has no login, proxy or certificate of this machine, so this \
question does not use your configuration of Git. Nothing was changed." ;;
  esac
}

argo() {
  kube --namespace argocd --request-timeout=20s "$@"
}

install_argocd() {
  kube apply --filename "$deploy/argocd/namespace.yaml" >/dev/null
  forget_unfinished_releases argocd
  helm --kubeconfig "$access" --kube-context "kind-$name" upgrade --install argocd "$ARGOCD_CHART@$ARGOCD_DIGEST" \
    --namespace argocd --values "$deploy/argocd/values.yaml" --wait --timeout 10m >/dev/null
}

# The project and the application. The address goes into the text that kubectl gets, and not into the file.
follow_branch() {
  local text
  text=$(<"$application_file")
  printf '%s\n' "${text//REPOSITORY/$repository}" | kube apply --filename - >/dev/null
}

# What the application says, in one answer: whether Argo CD still has to look at Git, whether an operation runs, how the last one
# ended, and whether the cluster is as in Git and healthy.
STATE='{{with .metadata.annotations}}{{if index . "argocd.argoproj.io/refresh"}}refresh{{end}}{{end}}|{{if .operation}}operation{{end}}|'
STATE=$STATE'{{with .status}}{{with .operationState}}{{.phase}}{{end}}|{{with .sync}}{{.status}}{{end}}|{{with .health}}{{.status}}{{end}}{{end}}'
# What Argo CD says: the message of the last operation, the conditions and each object that failed.
REASONS='{{with .status}}{{with .operationState}}{{with .message}}{{.}}{{"\n"}}{{end}}{{with .syncResult}}{{range .resources}}'
REASONS=$REASONS'{{if or (eq (print .status) "SyncFailed") (eq (print .hookPhase) "Failed") (eq (print .hookPhase) "Error")}}'
REASONS=$REASONS'{{.kind}} {{.name}}: {{with .message}}{{.}}{{end}}{{"\n"}}{{end}}{{end}}{{end}}{{end}}'
REASONS=$REASONS'{{range .conditions}}{{.type}}: {{.message}}{{"\n"}}{{end}}{{end}}'

# Sets refresh, operation, phase, sync and health. Fails when the cluster does not answer. Only the normal output is the state: a
# warning is no part of it.
read_state() {
  local both answer code=0
  # The error output goes past the inner $( ) into the outer one, and the normal output follows it after the mark \001.
  both=$({
    answer=$(argo get application northgate --output "go-template=$STATE" 2>&3) || code=$?
    printf '\001%s' "$answer"
    exit "$code"
  } 3>&1) || { last_error=${both%$'\n\001'*}; last_error=${last_error%$'\001'*}; return 1; }
  answer=${both##*$'\001'}
  last_error=''
  IFS='|' read -r refresh operation phase sync health <<<"$answer"
}

is_good() {
  [ "$sync $health" = 'Synced Healthy' ]
}

# It does not try the same commit again by itself after its last try.
has_given_up() {
  [ -z "$operation" ] && ! is_good && case $phase in Failed | Error) ;; *) false ;; esac
}

argo_fails() {
  local reasons
  reasons=$(argo get application northgate --output "go-template=$REASONS" 2>&1) || true
  fail "$reasons
$1"
}

still_trying() {
  argo_fails "${last_error:+$last_error
}After 10 minutes the version of $branch does not work, and Argo CD is still trying. The cluster stays."
}

# Each Deployment that Kubernetes has given up on, as the action "Restart" of Argo CD does. It stays Degraded until one more pod is
# ready, which can take minutes after the reason is gone, and Argo CD ends an operation at once when it finds it so.
restart_degraded() {
  local deployments deployment reason
  deployments=$(kube --namespace northgate --request-timeout=20s get deployments \
    --output 'jsonpath={range .items[*]}{.metadata.name}{" "}{.status.conditions[?(@.type=="Progressing")].reason}{"\n"}{end}')
  while read -r deployment reason; do
    [ "$reason" != ProgressDeadlineExceeded ] ||
      kube --namespace northgate --request-timeout=20s rollout restart "deployment/$deployment" >/dev/null </dev/null
  done <<<"$deployments"
}

# One new operation, with the options of the application that is in the cluster. Without a commit it takes the tip of the branch.
try_again() {
  local options retry
  options=$(argo get application northgate --output 'jsonpath={.spec.syncPolicy.syncOptions}')
  retry=$(argo get application northgate --output 'jsonpath={.spec.syncPolicy.retry}')
  restart_degraded
  argo patch application northgate --type=merge \
    --patch "{\"operation\":{\"sync\":{\"prune\":true,\"syncOptions\":$options},\"retry\":$retry}}" >/dev/null
}

# The status in the cluster can be the one from before a restart or a new commit. So it asks for a new one first: Argo CD removes
# the annotation after it has looked at Git, started what is needed and written the status, and nothing counts before that. When
# Argo CD has given up, create starts one new operation, and no second one. All of it has 10 minutes.
wait_for_argocd() {
  local until tried='' refresh='' operation='' phase='' sync='' health='' last_error=''
  until=$((SECONDS + 600))
  argo annotate application northgate argocd.argoproj.io/refresh=normal --overwrite >/dev/null
  while true; do
    sleep 2
    if read_state && [ -z "$refresh" ]; then
      # Synced and Healthy do not say that the operation has ended: a second try of it runs the migrations again.
      if [ -z "$operation" ] && is_good; then
        return
      fi
      if has_given_up; then
        [ -z "$tried" ] || argo_fails "Argo CD has given up with the version of $branch. The cluster stays."
        try_again
        tried=1
      fi
    fi
    [ "$SECONDS" -lt "$until" ] || still_trying
  done
}

create() {
  echo "Cluster $name..."
  create_cluster
  echo "Gateway..."
  install_gateway
  # For the passwords and the address. Argo CD takes it over.
  kube apply --filename "$deploy/base/namespace.yaml" >/dev/null
  create_passwords_and_address
  echo "Argo CD..."
  install_argocd
  follow_branch
  echo "Version of $branch..."
  wait_for_argocd
  check_accepted
  wait_for_answer
  say_address
}

# No last line says how to delete: the data can be the one of production.
case $command in
  create)
    require docker kind kubectl helm git curl perl
    unfinished='create did not finish. Correct the reason above and run the same command again: it goes on and keeps the data. If the version is the reason: "Roll back" in extras/deploy/README.md. For anything else: "When something goes wrong" there.'
    ;;
  delete)
    require docker git perl
    unfinished='delete did not finish. Correct the reason above and run the same command again.'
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
# Before anything is changed. Only the pods can reach a repository that --repository names, so nobody asks that one from here.
if [ "$command" = create ]; then
  [ -f "$application_file" ] || fail "extras/deploy/argocd/$environment.yaml is missing, so there is no environment $environment. \
Nothing was changed."
  if [ -z "$repository" ]; then
    address_of_origin
    require_release
  fi
fi
# In one block, which Bash reads completely before it starts: it reads a file while it runs, and an editor can write this one anew.
{
  run_command
  exit 0
}
