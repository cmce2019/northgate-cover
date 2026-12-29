# aks without logs, then with them, then without them: one environment, as a person changes it. aks-logs.spec.ts reads each
# plan and each state, so nothing is asserted here.
run "creation" {
  command = plan
}

run "created" {}

run "plan_on" {
  command = plan
  variables {
    logs = true
  }
}

run "on" {
  variables {
    logs = true
  }
}

run "plan_on_again" {
  command = plan
  variables {
    logs = true
  }
}

run "plan_off" {
  command = plan
}

run "off" {}

run "plan_off_again" {
  command = plan
}

run "plan_on_in_another_region" {
  command = plan
  variables {
    location = "westeurope"
    logs     = true
  }
}
