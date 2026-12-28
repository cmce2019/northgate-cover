# The commands of infra/aks/README.md with resources that do nothing. $1 is the case. Each check that fails says why and stops.
# create.sh has the plan and the apply of the README, and destroy.sh its terraform destroy, as a person pastes them.
set -eu
mkdir -p /work/refuse /work/wait /work/started

cluster=terraform_data.azurerm_kubernetes_cluster_aks
budget=terraform_data.azurerm_consumption_budget_subscription_monthly

fail() { echo "CASE FAILED: $*"; exit 1; }
same() { local is="$1" wanted="$2" why="$3"; [ "$is" = "$wanted" ] || fail "$why: '$is' and '$wanted'"; }
exists() { local resource="$1"; terraform state list 2>/dev/null | grep -qx "$resource"; }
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
  *) fail "unknown case $1" ;;
esac
echo "CASE PASSED: $1"
