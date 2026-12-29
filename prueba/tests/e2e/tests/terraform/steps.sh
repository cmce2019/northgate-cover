# The steps of extras/infra/README.md with resources that do nothing. $1 is the case. Each check that fails says why and stops.
set -eu
mkdir -p /work/refuse

fail() { echo "CASE FAILED: $*"; exit 1; }
value() { local expression="$1"; echo "$expression" | terraform console | tr -d '"'; }
database() { value terraform_data.database.output.password; }
backend() { value terraform_data.api.output.password; }
same() { local is="$1" wanted="$2" why="$3"; [ "$is" = "$wanted" ] || fail "$why: '$is' and '$wanted'"; }
other() { local is="$1" unwanted="$2" why="$3"; [ "$is" != "$unwanted" ] || fail "$why: '$is'"; }

# The number is the time in seconds, and in Azure a step takes longer than one.
next_second() { now=$(date +%s); while [ "$(date +%s)" = "$now" ]; do sleep 0.1; done; }

step1() {
  next_second
  terraform plan -replace=terraform_data.passwords -target=terraform_data.budget -target=terraform_data.job -out migrations.tfplan \
    && terraform apply migrations.tfplan
}
step3() { next_second; terraform plan -out northgate.tfplan && terraform apply northgate.tfplan; }
three_steps() {
  step1 || fail "step 1 does not work"
  step3 || fail "step 3 does not work"
  works
}
# Everybody has the same password and image, and there is nothing else to change.
works() {
  same "$(database)" "$(backend)" "the backend does not have the password of the database"
  same "$(database)" "$(value terraform_data.job.output.password)" "the migrations do not have the password of the database"
  same "$(value terraform_data.api.output.image)" "$(value var.image)" "the backend does not have the new image"
  next_second
  code=0; terraform plan -detailed-exitcode || code=$?
  same "$code" 0 "after the three steps there is something left to change"
}
refused() {
  local resource="$1" step="$2"
  touch "/work/refuse/$resource"
  if "$step"; then fail "$step worked, although $resource was refused"; fi
  rm "/work/refuse/$resource"
}
# As the provider of Azure after an update that failed: the state has the new values, and no mark to do it again.
forget_the_error() { local resource="$1"; terraform untaint "terraform_data.$resource"; }

terraform init

case "$1" in
  first-step-fails)
    refused database step1
    three_steps
    ;;
  password-refused)
    three_steps
    old=$(database)
    refused database step1
    forget_the_error database
    refused=$(database)
    other "$old" "$refused" "the state does not have the number that was refused"
    three_steps
    other "$refused" "$(database)" "step 1 does not write the refused password again"
    ;;
  second-person)
    three_steps
    old=$(backend)
    refused database step1
    same "$old" "$(backend)" "step 1 changed the backend"
    # Another folder with only the files of Git and the state, which is in Azure.
    mkdir /work/second
    cp ./*.tf terraform.tfstate /work/second
    cd /work/second
    terraform init
    three_steps
    other "$old" "$(backend)" "the second person does not give new passwords"
    ;;
  plan-applied-twice)
    three_steps
    step1
    if terraform apply migrations.tfplan 2>&1 | tee /tmp/output; then :; fi
    grep -q 'Saved plan is stale' /tmp/output || fail "the first plan can be applied twice"
    three_steps
    terraform plan -out northgate.tfplan
    step1
    if terraform apply northgate.tfplan 2>&1 | tee /tmp/output; then :; fi
    grep -q 'Saved plan is stale' /tmp/output || fail "a plan of before another step 1 can be applied"
    three_steps
    ;;
  backend-fails-first-time)
    step1
    refused api step3
    three_steps
    ;;
  backend-fails-in-a-change)
    three_steps
    export TF_VAR_image=second
    step1
    refused api step3
    forget_the_error api
    code=0; terraform plan -detailed-exitcode || code=$?
    same "$code" 0 "this case needs a state that hides the error"
    failed=$(backend)
    three_steps
    other "$failed" "$(backend)" "nothing starts a new revision"
    ;;
  last-step-days-later)
    step1
    number=$(database)
    step3
    same "$number" "$(database)" "step 3 gives the database another password than the migrations"
    works
    ;;
  only-the-budget-is-refused)
    refused budget step1
    refused budget step3
    same "$(database)" "$(backend)" "the backend is not there without the budget"
    three_steps
    ;;
  names)
    three_steps
    vault=$(value terraform_data.vault.output)
    echo "$vault" | grep -Eq '^[0-9a-f]{6,}$' || fail "the suffix is not the start of a SHA-256: $vault"
    three_steps
    same "$vault" "$(value terraform_data.vault.output)" "new passwords change the names"
    # "Start from zero" deletes the state.
    rm -f terraform.tfstate terraform.tfstate.backup
    three_steps
    other "$vault" "$(value terraform_data.vault.output)" "a new creation has the names of the old one"
    ;;
  *) fail "unknown case $1" ;;
esac
echo "CASE PASSED: $1"
