# What AKS would refuse or read in another way, and a setting that a second plan needs. Plan only, all simulated.
mock_provider "azurerm" {
  mock_data "azurerm_client_config" {
    defaults = {
      tenant_id = "00000000-0000-0000-0000-000000000000"
    }
  }
}

variables {
  subscription_id   = "00000000-0000-0000-0000-000000000000"
  monthly_budget    = 25
  budget_email      = "budget@example.com"
  allowed_addresses = ["192.0.2.7/32"]
}

run "a_range_that_does_not_start_at_its_first_address" {
  command         = plan
  expect_failures = [var.allowed_addresses]
  variables {
    allowed_addresses = ["192.0.2.7/32", "192.0.2.200/25"]
  }
}

run "zeros_as_one_address" {
  command         = plan
  expect_failures = [var.allowed_addresses]
  variables {
    allowed_addresses = ["0.0.0.0/32"]
  }
}

run "an_address_without_a_mask" {
  command         = plan
  expect_failures = [var.allowed_addresses]
  variables {
    allowed_addresses = ["192.0.2.7"]
  }
}

run "no_address" {
  command         = plan
  expect_failures = [var.allowed_addresses]
  variables {
    allowed_addresses = []
  }
}

run "a_range_of_more_than_256_addresses" {
  command         = plan
  expect_failures = [var.allowed_addresses]
  variables {
    allowed_addresses = ["192.0.2.0/23"]
  }
}

run "a_budget_below_1" {
  command         = plan
  expect_failures = [var.monthly_budget]
  variables {
    monthly_budget = 0
  }
}

run "a_text_that_is_no_email" {
  command         = plan
  expect_failures = [var.budget_email]
  variables {
    budget_email = "budget.example.com"
  }
}

run "a_machine_with_2_cpus" {
  command         = plan
  expect_failures = [var.machine_type]
  variables {
    machine_type = "Standard_D2s_v5"
  }
}

# Azure sets 10% by itself. A plan that does not say it wants to remove it, each time.
run "a_second_plan_does_not_remove_the_surge_of_azure" {
  command = plan

  assert {
    condition     = try(azurerm_kubernetes_cluster.aks.default_node_pool[0].upgrade_settings[0].max_surge, null) == "10%"
    error_message = "The plan does not say max_surge = 10%, which Azure sets."
  }
}

# The switch of LOGS.md. The limits of the workspace are what the person was told that the logs cost.
run "logs_on_with_a_daily_limit" {
  command = plan
  variables {
    logs = true
  }

  assert {
    condition = (
      try(azurerm_log_analytics_workspace.logs[0].daily_quota_gb, null) == 0.5 &&
      try(azurerm_log_analytics_workspace.logs[0].retention_in_days, null) == 30
    )
    error_message = "The workspace of the logs takes at most 0.5 GB a day and keeps the lines for 30 days."
  }
}
