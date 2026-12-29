#!/usr/bin/env bash
# Creates or deletes the local cluster in which Argo CD delivers the version of deployed/prod in two halves: the page to that
# cluster, and the backend to AKS. Must work with Bash 3.2 and any Docker. After an error or a stop, the same command finishes
# the work, and only delete deletes. It never creates, changes the machine of or deletes AKS: a person does that (extras/infra/aks).
# What it shares with ../cluster.sh and ../environment.sh: ../common.sh. What it has again from environment.sh, because that
# file is not changed: the question for the branch, the start of Argo CD and the wait for it.
set -euo pipefail

usage() {
  echo "Usage: extras/deploy/aks/aks.sh create|delete [--rehearsal [--cluster <name>] [--repository <address>]]" >&2
  echo "${1:-}Nothing was changed." >&2
  exit 2
}

[ $# -ge 1 ] || usage
command=$1
shift
case $command in create | delete) ;; *) usage ;; esac
rehearsal='' name='' repository=''
while [ $# -gt 0 ]; do
  case $1 in
    --rehearsal)
      rehearsal=1
      shift
      continue
      ;;
    --cluster | --repository) [ $# -ge 2 ] && [ -n "$2" ] || usage ;;
    *) usage ;;
  esac
  if [ "$1" = --cluster ]; then name=$2; else repository=$2; fi
  shift 2
done
[ -n "$rehearsal" ] || [ -z "$name$repository" ] || usage '--cluster and --repository need --rehearsal. '
# The words of this cluster in a command that a message names.
target=''
[ -z "$rehearsal" ] || target=' --rehearsal'
if [ -n "$name" ]; then
  target="$target --cluster $name"
else
  name=northgate-aks-prod
fi
[[ $name =~ ^[a-z0-9][a-z0-9-]*$ ]] || usage
ADDRESS_FORM='^https?://[A-Za-z0-9._~:/%+-]+$'
[ -z "$repository" ] || [[ $repository =~ $ADDRESS_FORM ]] || usage

aks=$(cd "$(dirname "$0")" && /bin/pwd -P)
deploy=$(dirname "$aks")
. "$deploy/common.sh"
owner=$(environment_of "$name")
[ -z "$owner" ] || fail "The cluster $name belongs to the environment $owner: use extras/deploy/environment.sh. Nothing was changed."
script=extras/deploy/aks/aks.sh
memory_mib=3200
if [ "$command" = create ]; then
  port_with_slot 28380
fi

# The namespace of the backend. The one of the page is northgate, as everywhere.
BACKEND_NAMESPACE=northgate-prod
branch=deployed/prod
# The access of the person to AKS ("See" in extras/infra/aks/README.md), and the three values of the login.
person_access=$root/.local/aks.kubeconfig
settings_file=$root/.local/aks.env
ID_FORM='^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$'
ARGOCD_CHART=oci://ghcr.io/argoproj/argo-helm/argo-cd
ARGOCD_DIGEST=sha256:2709b205f2cc5c2e9e013e2c7bb47b6ae295978e4a2bbcd02778862ecbdcaca3
tenant='' web_client='' api_client=''
# The address of the backend as Argo CD and the pods use it, the address at which this machine asks it, and its authority.
backend_address='' asked_at='' authority=''
access_ends=''
# The backend of a local cluster that is there already.
followed=''

# The last value of one line of the file, which is never run.
setting() {
  sed -n "s/^$1=//p" "$settings_file" | tail -n 1 | tr -d '\r'
}

# The three values of the login. Every message names the line, never its value.
read_settings() {
  local key value wrong=''
  [ -f "$settings_file" ] || fail "The file .local/aks.env is missing. It has three lines: LOGIN_TENANT=, WEB_CLIENT_ID= and \
API_CLIENT_ID=, each with an ID of Entra ID (\"The login\" in extras/deploy/aks/README.md). Nothing was changed."
  for key in LOGIN_TENANT WEB_CLIENT_ID API_CLIENT_ID; do
    value=$(setting "$key")
    if [ -z "$value" ]; then
      wrong="$wrong$key is missing in .local/aks.env. "
    elif ! [[ $value =~ $ID_FORM ]]; then
      wrong="$wrong$key in .local/aks.env is not an ID, such as 00000000-0000-0000-0000-000000000000, without quotes. "
    fi
  done
  [ -z "$wrong" ] || fail "${wrong}Correct the file and run the same command again. Nothing was changed."
  tenant=$(setting LOGIN_TENANT)
  web_client=$(setting WEB_CLIENT_ID)
  api_client=$(setting API_CLIENT_ID)
}

# One field of the cluster of an access file: the person's one, or "kube" for the local cluster.
cluster_field() {
  local field=$2
  if [ "$1" = kube ]; then set -- kube; else set -- kubectl --kubeconfig "$1"; fi
  "$@" config view --raw --minify --flatten --output "jsonpath={.clusters[0].cluster.$field}"
}

read_person_access() {
  local again="Write it again as in \"See\" of extras/infra/aks/README.md. Nothing was changed."
  [ -f "$person_access" ] || fail "The access file .local/aks.kubeconfig is missing. $again"
  backend_address=$(cluster_field "$person_access" server) || fail "The access file .local/aks.kubeconfig cannot be read. $again"
  authority=$(cluster_field "$person_access" certificate-authority-data) || authority=''
  [[ $backend_address =~ ^https://[A-Za-z0-9._:-]+(/[A-Za-z0-9._/-]*)?$ ]] && [[ $authority =~ ^[A-Za-z0-9+/=]+$ ]] ||
    fail "The access file .local/aks.kubeconfig has no address and authority of a cluster. $again"
  # The access of a local cluster, such as the one of the local production, is easy to mix up with the one of AKS. kind
  # always writes such a host, and AKS never has one.
  local host=${backend_address#https://}
  host=${host%%[:/]*}
  [[ ! $host =~ ^(localhost|0\.0\.0\.0|127\..*)$ ]] ||
    fail "The access file .local/aks.kubeconfig is for a cluster on this computer, not for AKS. $again"
  asked_at=$backend_address
}

# In the rehearsal the local cluster is the backend too: pods reach it by the name of its node, this machine by its access file.
read_rehearsal_access() {
  asked_at=$(cluster_field kube server)
  authority=$(cluster_field kube certificate-authority-data)
}

# The pwd of the system and the address, as in environment.sh.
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
no such address. Set such an origin and run the same command again. Nothing was changed."
}

# Asks for the branch as Argo CD does: without any login, proxy or certificate of this machine.
require_version() {
  local answer code=0
  echo "Branch $branch at $repository..."
  answer=$(cd / && env -i PATH="$PATH" HOME=/dev/null GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 GIT_TERMINAL_PROMPT=0 \
    git -c credential.helper= -c http.lowSpeedLimit=1 -c http.lowSpeedTime=10 \
    ls-remote --exit-code "$repository" "refs/heads/$branch" 2>&1) || code=$?
  case $code in
    0) ;;
    2) fail "There is no version yet: $repository has no branch $branch. The job deploy of a green run of release writes it. \
Wait for it and run the same command again. Nothing was changed." ;;
    *) fail "$answer
Git at $repository did not answer, or it needs a login. Argo CD has no login, proxy or certificate of this machine, so this \
question does not use your configuration of Git. Nothing was changed." ;;
  esac
}

# The backend, with the access of the person. In the rehearsal it is the local cluster.
backend() {
  if [ -n "$rehearsal" ]; then
    kube --request-timeout=30s "$@"
  else
    kubectl --kubeconfig "$person_access" --request-timeout=30s "$@"
  fi
}

# Applies the text of standard input, so that no value is an argument of a program.
apply_to_backend() {
  backend apply --server-side --force-conflicts --filename - >/dev/null
}

apply_here() {
  kube apply --server-side --force-conflicts --filename - >/dev/null
}

# A local cluster delivers to one backend. Another one would get its version and its access. $1 says what was changed.
require_same_backend() {
  followed=$(ours get configmap northgate-backend --ignore-not-found --output 'jsonpath={.data.ADDRESS}')
  [ -z "$followed" ] || [ "$followed" = "$backend_address" ] || fail "The cluster $name delivers to another backend: a rehearsal, \
or an AKS that was created again. $1 Delete it first, which deletes only the local cluster: $script delete$target"
}

# The settings of the login for the page, as extras/infra/page/default.conf.template answers /login.json.
write_login_of_the_page() {
  printf "apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: northgate-address\n  namespace: northgate\ndata:\n  login.json: '%s'\n" \
    "{\"issuer\":\"https://login.microsoftonline.com/$tenant/v2.0\",\"clientId\":\"$web_client\",\"scope\":\"openid profile offline_access api://$api_client/access\"}" |
    apply_here
}

# kind has no Cilium, and the backend has one object of it. An empty type, only for the rehearsal.
add_cilium_type() {
  apply_here <<'CRD'
apiVersion: apiextensions.k8s.io/v1
kind: CustomResourceDefinition
metadata:
  name: ciliumnetworkpolicies.cilium.io
spec:
  group: cilium.io
  names: {kind: CiliumNetworkPolicy, plural: ciliumnetworkpolicies, singular: ciliumnetworkpolicy}
  scope: Namespaced
  versions:
    - name: v2
      served: true
      storage: true
      schema:
        openAPIV3Schema: {type: object, x-kubernetes-preserve-unknown-fields: true}
CRD
  kube wait --for=condition=Established --timeout=60s crd/ciliumnetworkpolicies.cilium.io >/dev/null
}

# The namespace of the backend, the two accounts, the passwords of the database and the login of the API.
prepare_backend() {
  local found
  # Also the namespace.
  backend apply --filename "$aks/access.yaml" >/dev/null
  # Only what is missing: a new password would not open the database that is there.
  found=$(backend --namespace "$BACKEND_NAMESPACE" get secret northgate-passwords --ignore-not-found --output name)
  if [ -z "$found" ]; then
    printf 'apiVersion: v1\nkind: Secret\nmetadata:\n  name: northgate-passwords\n  namespace: %s\nstringData:\n  DB_PASSWORD: "%s"\n  DB_APP_PASSWORD: "%s"\n' \
      "$BACKEND_NAMESPACE" "$(random_password)" "$(random_password)" | backend create --filename - >/dev/null
  fi
  printf 'apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: northgate-address\n  namespace: %s\ndata:\n  OIDC_ISSUER_URI: "%s"\n  OIDC_AUDIENCE: "%s"\n  OIDC_JWK_SET_URI: "%s"\n' \
    "$BACKEND_NAMESPACE" "https://login.microsoftonline.com/$tenant/v2.0" "$api_client" \
    "https://login.microsoftonline.com/$tenant/discovery/v2.0/keys" | apply_to_backend
}

# The access file of one account, on one line: <address> <token>.
access_file() {
  printf '{"apiVersion":"v1","kind":"Config","current-context":"backend","clusters":[{"name":"backend","cluster":{"server":"%s","certificate-authority-data":"%s"}}],"users":[{"name":"backend","user":{"token":"%s"}}],"contexts":[{"name":"backend","context":{"cluster":"backend","user":"backend","namespace":"%s"}}]}' \
    "$1" "$authority" "$2" "$BACKEND_NAMESPACE"
}

# Sets token to a new one of an account, after the backend has answered a question with it. access_ends is the first end of them.
new_token() {
  local account=$1 answer ends try
  answer=$(backend --namespace "$BACKEND_NAMESPACE" create token "$account" --duration=24h \
    --output 'jsonpath={.status.token} {.status.expirationTimestamp}') ||
    fail "The backend gave no token for the account $account."
  token=${answer%% *}
  ends=${answer#* }
  # The new role can need a moment. The token is in no argument and in no file.
  for try in 1 2 3 4 5; do
    if answer=$(access_file "$asked_at" "$token" |
      kubectl --kubeconfig /dev/stdin get deployments --request-timeout=20s 2>&1); then
      [ -n "$access_ends" ] && [[ $access_ends < $ends ]] || access_ends=$ends
      return 0
    fi
    [ "$try" = 5 ] || sleep 2
  done
  fail "$answer
The backend refuses the token of the account $account. Argo CD did not get it. On AKS this stops the delivery: tell who planned it."
}

# A time of Kubernetes, such as 2026-12-29T07:44:03Z, as date and HH:MM in the time zone of this machine.
local_time() {
  perl -MPOSIX=strftime -MTime::Local=timegm -e '
    $ARGV[0] =~ /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d):(\d\d)(?:\.\d+)?Z$/ or exit 1;
    print strftime("%Y-%m-%d %H:%M", localtime(timegm($6, $5, $4, $3, $2 - 1, $1)))' "$1"
}

# Both accesses into the local cluster: one for the tunnel and the job, one for Argo CD. The address is not in Git.
give_access() {
  local token page_token argocd_token found
  new_token argocd
  argocd_token=$token
  new_token page
  page_token=$token
  printf "apiVersion: v1\nkind: Secret\nmetadata:\n  name: northgate-backend-access\n  namespace: northgate\nstringData:\n  kubeconfig: '%s'\n" \
    "$(access_file "$backend_address" "$page_token")" | apply_here
  printf "apiVersion: v1\nkind: Secret\nmetadata:\n  name: backend\n  namespace: argocd\n  labels:\n    argocd.argoproj.io/secret-type: cluster\nstringData:\n  name: backend\n  server: \"%s\"\n  namespaces: %s\n  clusterResources: \"false\"\n  config: '{\"bearerToken\":\"%s\",\"tlsClientConfig\":{\"caData\":\"%s\"}}'\n" \
    "$backend_address" "$BACKEND_NAMESPACE" "$argocd_token" "$authority" | apply_here
  # A tunnel that runs keeps the old token until it connects again, so it starts again now. The old pods stay until the new
  # ones are ready.
  found=$(ours get deployment tunnel --ignore-not-found --output name)
  [ -z "$found" ] || ours rollout restart deployment/tunnel >/dev/null
}

argo() {
  kube --namespace argocd --request-timeout=20s "$@"
}

install_argocd() {
  forget_unfinished_releases argocd
  helm --kubeconfig "$access" --kube-context "kind-$name" upgrade --install argocd "$ARGOCD_CHART@$ARGOCD_DIGEST" \
    --namespace argocd --values "$deploy/argocd/values.yaml" --values "$aks/argocd-values.yaml" --wait --timeout 10m >/dev/null
}

follow_branch() {
  local text
  text=$(<"$aks/applications.yaml")
  text=${text//REPOSITORY/$repository}
  printf '%s\n' "${text//BACKEND/$backend_address}" | kube apply --filename - >/dev/null
}

# What an application says, and why. As in environment.sh.
STATE='{{with .metadata.annotations}}{{if index . "argocd.argoproj.io/refresh"}}refresh{{end}}{{end}}|{{if .operation}}operation{{end}}|'
STATE=$STATE'{{with .status}}{{with .operationState}}{{.phase}}{{end}}|{{with .sync}}{{.status}}{{end}}|{{with .health}}{{.status}}{{end}}{{end}}'
REASONS='{{with .status}}{{with .operationState}}{{with .message}}{{.}}{{"\n"}}{{end}}{{with .syncResult}}{{range .resources}}'
REASONS=$REASONS'{{if or (eq (print .status) "SyncFailed") (eq (print .hookPhase) "Failed") (eq (print .hookPhase) "Error")}}'
REASONS=$REASONS'{{.kind}} {{.name}}: {{with .message}}{{.}}{{end}}{{"\n"}}{{end}}{{end}}{{end}}{{end}}'
REASONS=$REASONS'{{range .conditions}}{{.type}}: {{.message}}{{"\n"}}{{end}}{{end}}'

# Sets refresh, operation, phase, sync and health of an application. Fails when the cluster does not answer. Only the normal
# output is the state: a warning is no part of it.
read_state() {
  local both answer code=0
  both=$({
    answer=$(argo get application "$1" --output "go-template=$STATE" 2>&3) || code=$?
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

has_given_up() {
  [ -z "$operation" ] && ! is_good && case $phase in Failed | Error) ;; *) false ;; esac
}

argo_fails() {
  local application reasons=''
  for application in backend page; do
    reasons="$reasons$application:
$(argo get application "$application" --output "go-template=$REASONS" 2>&1 || true)
"
  done
  fail "$reasons
$1"
}

# Each Deployment of the backend that Kubernetes has given up on, as the action "Restart" of Argo CD does.
restart_degraded() {
  local deployments deployment reason
  deployments=$(backend --namespace "$BACKEND_NAMESPACE" get deployments \
    --output 'jsonpath={range .items[*]}{.metadata.name}{" "}{.status.conditions[?(@.type=="Progressing")].reason}{"\n"}{end}')
  while read -r deployment reason; do
    [ "$reason" != ProgressDeadlineExceeded ] ||
      backend --namespace "$BACKEND_NAMESPACE" rollout restart "deployment/$deployment" >/dev/null </dev/null
  done <<<"$deployments"
}

# One new operation of the backend, with the options of the application that is in the cluster.
try_again() {
  local options retry
  options=$(argo get application backend --output 'jsonpath={.spec.syncPolicy.syncOptions}')
  retry=$(argo get application backend --output 'jsonpath={.spec.syncPolicy.retry}')
  restart_degraded
  argo patch application backend --type=merge \
    --patch "{\"operation\":{\"sync\":{\"prune\":true,\"syncOptions\":$options},\"retry\":$retry}}" >/dev/null
}

# Both halves, together at most 15 minutes. As in environment.sh: the status can be an old one, so it first asks for a new one,
# and when Argo CD has given up with the backend, one new operation starts and no second one. The page has no such try,
# because its retry has no end.
wait_for_argocd() {
  local until application good tried='' refresh='' operation='' phase='' sync='' health='' last_error=''
  until=$((SECONDS + 900))
  for application in backend page; do
    argo annotate application "$application" argocd.argoproj.io/refresh=normal --overwrite >/dev/null
  done
  while true; do
    sleep 2
    good=0
    for application in backend page; do
      read_state "$application" && [ -z "$refresh" ] || continue
      if [ -z "$operation" ] && is_good; then
        good=$((good + 1))
      elif [ "$application" = backend ] && has_given_up; then
        [ -z "$tried" ] || argo_fails "Argo CD has given up with the backend of $branch. The cluster stays."
        try_again
        tried=1
      fi
    done
    [ "$good" -lt 2 ] || return 0
    [ "$SECONDS" -lt "$until" ] || argo_fails "${last_error:+$last_error
}After 15 minutes the version of $branch does not work, and Argo CD is still trying. The cluster stays. If the branch has no \
folder deploy/aks yet, wait for the job deploy of release."
  done
}

# As check_accepted of common.sh, without the login, which this cluster does not have.
check_page_accepted() {
  local object condition path try state
  for object in gateway/northgate:Programmed httproute/api:Accepted httproute/web:Accepted httproute/api:ResolvedRefs \
    httproute/web:ResolvedRefs snippetspolicy/northgate:Accepted snippetsfilter/api:Accepted snippetsfilter/web:Accepted; do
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
    [ "$state" = True ] || fail "The gateway did not accept $object ($condition): \
$(ours get "$object" --output "jsonpath={$path.conditions[*].message}")"
  done
}

# As wait_for_answer of common.sh, without the login: our gateway answers, and the backend behind it.
wait_for_backend_answer() {
  local mark log until others=0
  mark=cluster-check-$(random_password)
  until=$((SECONDS + 180))
  while [ "$SECONDS" -lt "$until" ]; do
    if [ "$(ask --write-out '%{http_code}' "$url/api/v1/health" || true)" = 200 ]; then
      ask "$url/api/v1/$mark" || true
      if log=$(ours logs --selector gateway.networking.k8s.io/gateway-name=northgate --container nginx --tail=-1 --since=2m); then
        case $log in *"$mark"*) return ;; esac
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
  # Before anything changes. A stopped cluster, or one without its access file, can only be asked after it runs again.
  if [ -n "$node_found" ] && [ "$node_running" = true ] && [ -f "$access" ]; then
    require_same_backend 'Nothing was changed.'
  fi
  # create_cluster starts a node at whose port nothing answers.
  local changed='Nothing was changed.'
  [ -z "$node_found" ] || answers "$port" || changed='The cluster runs again. Nothing else was changed.'
  create_cluster
  if [ -n "$rehearsal" ]; then
    read_rehearsal_access
  fi
  require_same_backend "$changed"
  # The namespace of the page, for what follows. Argo CD takes it over.
  kube apply --server-side --force-conflicts --filename "$deploy/base/namespace.yaml" >/dev/null
  [ -n "$followed" ] || ours create configmap northgate-backend --from-literal="ADDRESS=$backend_address" >/dev/null
  echo "Gateway..."
  install_gateway
  write_login_of_the_page
  echo "Backend..."
  if [ -n "$rehearsal" ]; then
    add_cilium_type
  fi
  prepare_backend
  kube apply --filename "$deploy/argocd/namespace.yaml" >/dev/null
  give_access
  echo "Argo CD..."
  install_argocd
  follow_branch
  echo "Version of $branch..."
  wait_for_argocd
  check_page_accepted
  wait_for_backend_answer
  # A text that is no such time is shown as it is.
  echo "Argo CD and the page can reach the backend until $(local_time "$access_ends" || echo "$access_ends"). To renew it: \
$script create$target"
  echo "Northgate Cover: $url"
}

delete_local() {
  delete
  echo "Only the local cluster $name was deleted. An AKS that you created stays and costs money until you delete it: \
\"Delete\" in extras/infra/aks/README.md."
}

case $command in
  create)
    require docker kind kubectl helm git curl perl
    unfinished="create did not finish. Correct the reason above and run the same command again: it goes on and keeps the data. \
If the version is the reason: \"Roll back\" in extras/deploy/README.md. For anything else: \"When something goes wrong\" in extras/deploy/aks/README.md."
    ;;
  delete)
    require docker git perl
    unfinished='delete did not finish. Correct the reason above and run the same command again.'
    ;;
esac
keep_docker
lock
check
# Everything else that can refuse, before anything is changed.
if [ "$command" = create ]; then
  if [ -n "$rehearsal" ]; then
    backend_address=https://$node:6443
  else
    read_person_access
  fi
  read_settings
  if [ -z "$repository" ]; then
    address_of_origin
    require_version
  fi
else
  command=delete_local
fi
# In one block, which Bash reads completely before it starts: it reads a file while it runs, and an editor can write this one anew.
{
  run_command
  exit 0
}
