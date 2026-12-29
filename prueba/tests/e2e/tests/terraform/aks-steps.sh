# The commands of extras/infra/aks/README.md with resources that do nothing. $1 is the case. Each check that fails says why and stops.
# create.sh has the plan and the apply of the README, and destroy.sh its terraform destroy, as a person pastes them.
set -eu
mkdir -p /work/refuse /work/wait /work/started /work/names

cluster=terraform_data.azurerm_kubernetes_cluster_aks
budget=terraform_data.azurerm_consumption_budget_subscription_monthly
workspace=terraform_data.azurerm_log_analytics_workspace_logs
rule=terraform_data.azurerm_monitor_data_collection_rule_logs
link=terraform_data.azurerm_monitor_data_collection_rule_association_logs

fail() { echo "CASE FAILED: $*"; exit 1; }
same() { local is="$1" wanted="$2" why="$3"; [ "$is" = "$wanted" ] || fail "$why: '$is' and '$wanted'"; }
exists() { local resource="$1"; terraform state list 2>/dev/null | grep -qxF "$resource"; }
id() { local resource="$1"; echo "$resource.id" | terraform console; }

create() { sh /work/create.sh; }
created() { create || fail "the commands of the README do not create the environment"; nothing_left; }
nothing_left() {
  exists $cluster && exists $budget || fail "the cluster or the budget is not there"
  create | tee /tmp/output
  grep -q 'No changes' /tmp/output || fail "the commands of the README again do not say No changes"
}
create_refused() {
  local resource="$1"
  touch "/work/refuse/$resource"
  if create; then fail "no error, although $resource was refused"; fi
  rm "/work/refuse/$resource"
}

# As LOGS.md says: the switch in terraform.tfvars, and the same two commands.
logs_on() { echo 'logs = true' >> terraform.tfvars; }
logs_off() { sed -i '/^logs /d' terraform.tfvars; }
has_logs() { exists "$workspace[0]" && exists "$rule[0]" && exists "$link[0]"; }
# $1 is the plan that a person has to see. The output stays in /tmp/output.
changed() {
  local plan="$1"
  create > /tmp/output 2>&1 || { cat /tmp/output; fail "the commands of the README do not change the logs"; }
  cat /tmp/output
  grep -qF "Plan: $plan." /tmp/output || fail "the plan does not say $plan"
}
# $1 happens before $2 in /tmp/output, and both happen.
before() {
  local first="$1" second="$2"
  local at later
  at=$(grep -nF "$first" /tmp/output | head -n 1 | cut -d: -f1)
  later=$(grep -nF "$second" /tmp/output | head -n 1 | cut -d: -f1)
  [ -n "$at" ] && [ -n "$later" ] && [ "$at" -lt "$later" ] || fail "'$first' is not before '$second'"
}
same_cluster_and_budget() {
  same "$cluster_id" "$(id $cluster)" "the logs replace the cluster"
  same "$budget_id" "$(id $budget)" "the logs replace the budget"
}
cluster_not_touched() {
  if grep "^$cluster: " /tmp/output | grep -qv 'Refreshing state'; then
    fail "the cluster was touched, although there is no workspace that works"
  fi
}
# What Azure leaves after it refused a name that is taken: the workspace $workspace_id, tainted, and no other copy of it.
only_the_workspace_of_before() {
  if grep -q '"deposed"' terraform.tfstate; then fail "the state has a left-over copy of the workspace"; fi
  same "$(id "$workspace[0]")" "$workspace_id" "the state has another workspace than before"
  terraform state show "$workspace[0]" | grep -qF "$workspace[0]: (tainted)" || fail "the workspace of before is not tainted"
}
# Azure refuses $1 when a person turns the logs on. Then the same commands go on, and in a second try they go back.
logs_refused() {
  local resource="$1"
  created
  cluster_id=$(id $cluster) budget_id=$(id $budget)
  for next in on back; do
    logs_on
    # In a shell of its own: when it fails, it stops only that one, and the reason is in the file.
    (create_refused "$resource") > /tmp/output 2>&1 || { cat /tmp/output; fail "Azure refuses $resource, and that is not an error"; }
    cat /tmp/output
    if [ "$resource" = "$cluster.change" ]; then
      # The error is of the apply, when the workspace is there, and not of the plan.
      before "$workspace[0]: Creation complete" "$cluster: Modifying"
      before "$cluster: Modifying" "Azure refuses the change of $cluster."
      exists "$workspace[0]" || fail "this case needs a workspace"
      if exists "$link[0]"; then fail "the link is there, although the change of the cluster was refused"; fi
    else
      grep -q "^$resource\[0\]: Creating" /tmp/output || fail "nobody asked Azure for $resource"
    fi
    same_cluster_and_budget
    if [ "$resource" = "$workspace" ]; then cluster_not_touched; fi
    if [ $next = on ]; then
      create || fail "the same commands do not go on after $resource was refused"
      has_logs || fail "the logs are not there after $resource was refused once"
      nothing_left
      same_cluster_and_budget
    fi
    logs_off
    create || fail "the same commands do not go back after $resource was refused"
    same "$(terraform state list | grep -c _logs || :)" 0 "something of the logs is left"
    nothing_left
    same_cluster_and_budget
  done
}

destroy() { local answer="$1"; echo "$answer" | sh /work/destroy.sh; }

terraform init

case "$1" in
  budget-refused)
    create_refused $budget
    exists $cluster || fail "the cluster is not there without the budget"
    first=$(id $cluster)
    create_refused $budget
    same "$first" "$(id $cluster)" "the second time replaces the cluster"
    created
    same "$first" "$(id $cluster)" "creating the budget later replaces the cluster"
    ;;
  cluster-refused-or-stopped)
    create_refused $cluster
    exists $budget || fail "the budget is not there without the cluster"
    first=$(id $budget)
    touch /work/wait/$cluster
    create &
    until [ -e /work/started/$cluster ]; do sleep 0.1; done
    pkill -TERM -x terraform
    if wait $!; then fail "no error, although somebody stopped the apply"; fi
    rm /work/wait/$cluster
    created
    same "$first" "$(id $budget)" "creating the cluster later replaces the budget"
    ;;
  again)
    created
    first=$(id $cluster)
    # Another folder with only the files of Git, the same values, and the state, which is in Azure.
    mkdir /work/second
    cp ./*.tf terraform.tfvars terraform.tfstate /work/second
    (cd /work/second && terraform init && nothing_left)
    # A changed value, and then a plan that is older than the state.
    grep -q '^monthly_budget *= 100$' terraform.tfvars || fail "the example of the README does not have monthly_budget = 100"
    sed -i 's/^monthly_budget .*/monthly_budget = 120/' terraform.tfvars
    create || fail "the commands of the README do not change a value"
    same "$(echo "$budget.output.monthly_budget" | terraform console)" 120 "the budget does not have the new value"
    same "$first" "$(id $cluster)" "a new budget replaces the cluster"
    if tail -n 1 /work/create.sh | sh 2>&1 | tee /tmp/output; then :; fi
    grep -q 'Saved plan is stale' /tmp/output || fail "the same plan can be applied twice"
    nothing_left
    ;;
  delete)
    created
    destroy no | tee /tmp/output || :
    grep -q 'Destroy cancelled' /tmp/output || fail "terraform destroy does not ask"
    exists $cluster || fail "no deletes the cluster"
    touch /work/refuse/destroy
    if destroy yes; then fail "no error, although Azure refused to delete"; fi
    exists $cluster || fail "this case needs an environment that is still there"
    rm /work/refuse/destroy
    # Another computer: only the subscription counts, and the other values are other valid ones.
    mkdir /work/second
    cp ./*.tf terraform.tfstate /work/second
    grep '^subscription_id' terraform.tfvars > /work/second/terraform.tfvars
    printf '%s\n' 'monthly_budget = 1' 'budget_email = "other@example.com"' 'allowed_addresses = ["192.0.2.9/32"]' >> /work/second/terraform.tfvars
    cd /work/second
    terraform init
    destroy yes || fail "terraform destroy again does not work"
    same "$(terraform state list)" "" "something is left"
    # The environment exists and the state is lost.
    created
    rm -f terraform.tfstate terraform.tfstate.backup
    destroy yes | tee /tmp/output
    grep -q 'No objects need to be destroyed' /tmp/output || fail "terraform destroy without a state says something else"
    ;;
  logs-on-and-off)
    created
    has_logs && fail "the logs are there, although nobody asked for them"
    cluster_id=$(id $cluster) budget_id=$(id $budget)
    for time in first second; do
      logs_on
      changed "3 to add, 1 to change, 0 to destroy"
      has_logs || fail "the logs are not on"
      before "$workspace[0]: Creation complete" "$cluster: Modifying"
      nothing_left
      same_cluster_and_budget
      logs_off
      changed "0 to add, 1 to change, 3 to destroy"
      before "$cluster: Modifications complete" "$workspace[0]: Destroying"
      same "$(terraform state list | grep -c _logs || :)" 0 "something of the logs is left"
      nothing_left
      same_cluster_and_budget
    done
    ;;
  logs-workspace-refused) logs_refused $workspace ;;
  logs-workspace-stored-and-then-refused)
    created
    cluster_id=$(id $cluster) budget_id=$(id $budget)
    logs_on
    (create_refused $workspace.later) > /tmp/output 2>&1 || { cat /tmp/output; fail "Azure refuses a later step, and that is not an error"; }
    cat /tmp/output
    [ -d "/work/names/$workspace" ] || fail "this case needs a workspace that exists"
    cluster_not_touched
    workspace_id=$(id "$workspace[0]")
    only_the_workspace_of_before
    for time in first second; do
      cp terraform.tfstate /tmp/before
      if create > /tmp/output 2>&1; then cat /tmp/output; fail "the same commands go on, although the name of the workspace is taken"; fi
      # In the state that the refused try left, before the one of before is back.
      same_cluster_and_budget
      # Azure creates nothing with a taken name, and then Terraform keeps the workspace of before as it was. Here the refused stand-in
      # would stay in the state beside it. Off can then fail, because Terraform plans the leftover and the cluster in no fixed order.
      cp /tmp/before terraform.tfstate
      cat /tmp/output
      before "$workspace[0] is tainted, so must be replaced" "Azure: $workspace already exists"
      only_the_workspace_of_before
      cluster_not_touched
      same_cluster_and_budget
    done
    logs_off
    create > /tmp/output 2>&1 || { cat /tmp/output; fail "logs = false does not clean up"; }
    cat /tmp/output
    grep "^$workspace\[0\]" /tmp/output | grep -q 'Destruction complete' || fail "the workspace was not deleted"
    same "$(terraform state list | grep -c _logs || :)" 0 "something of the logs is left"
    # Terraform runs no provisioner when it deletes a tainted resource, so the name becomes free here.
    rmdir "/work/names/$workspace"
    nothing_left
    same_cluster_and_budget
    logs_on
    changed "3 to add, 1 to change, 0 to destroy"
    has_logs || fail "the logs are not on after off and on"
    nothing_left
    same_cluster_and_budget
    ;;
  logs-rule-refused) logs_refused $rule ;;
  logs-link-refused) logs_refused $link ;;
  logs-change-of-the-cluster-refused) logs_refused $cluster.change ;;
  logs-delete)
    created
    logs_on
    changed "3 to add, 1 to change, 0 to destroy"
    has_logs || fail "the logs are not on"
    logs_off
    destroy yes || fail "terraform destroy does not work with the logs on"
    same "$(terraform state list)" "" "something is left"
    ;;
  *) fail "unknown case $1" ;;
esac
echo "CASE PASSED: $1"
