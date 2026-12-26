run "budget_warns_the_email" {
  assert {
    condition     = azurerm_consumption_budget_subscription.monthly.amount == 25
    error_message = "The amount is not monthly_budget."
  }
  assert {
    condition     = azurerm_consumption_budget_subscription.monthly.subscription_id == "/subscriptions/00000000-0000-0000-0000-000000000000"
    error_message = "The budget is not on the subscription."
  }
  assert {
    # Names are unique in a subscription, and E10 has another budget there.
    condition     = azurerm_consumption_budget_subscription.monthly.name == "northgate-container-apps"
    error_message = "The budget is not northgate-container-apps."
  }
  assert {
    # Null is the value of the provider, In.
    condition = try(
      length(azurerm_consumption_budget_subscription.monthly.filter[0].tag) == 0
      && one(azurerm_consumption_budget_subscription.monthly.filter[0].dimension).name == "ResourceGroupName"
      && coalesce(one(azurerm_consumption_budget_subscription.monthly.filter[0].dimension).operator, "In") == "In",
    false)
    error_message = "The budget does not have one filter, only by ResourceGroupName."
  }
  assert {
    # Azure bills a load balancer and an address in the second group.
    condition = try(
      sort(one(azurerm_consumption_budget_subscription.monthly.filter[0].dimension).values)
      == sort([azurerm_resource_group.main.name, local.verifier.azurerm_container_app_environment[0].infrastructure_resource_group_name]),
    false)
    error_message = "The budget does not count exactly the two resource groups of the environment."
  }
  assert {
    # Null is the value of the provider, Monthly.
    condition     = coalesce(azurerm_consumption_budget_subscription.monthly.time_grain, "Monthly") == "Monthly"
    error_message = "The budget is not monthly."
  }
  assert {
    condition     = join(" ", sort([for n in azurerm_consumption_budget_subscription.monthly.notification : format("%03d", n.threshold)])) == "050 080 100"
    error_message = "The warnings are not at 50, 80 and 100%, once each."
  }
  assert {
    # Null is the value of the provider: Actual, and enabled.
    condition = alltrue([for n in azurerm_consumption_budget_subscription.monthly.notification :
      coalesce(n.threshold_type, "Actual") == "Actual" && coalesce(n.enabled, true) && startswith(n.operator, "GreaterThan")
    ])
    error_message = "A warning is not active for what was really spent."
  }
  assert {
    condition     = alltrue([for n in azurerm_consumption_budget_subscription.monthly.notification : try(tolist(n.contact_emails), []) == tolist(["budget@example.com"])])
    error_message = "A warning does not go to budget_email, or goes to another one too."
  }
  assert {
    # The second month is for an apply in the last minutes of the first one.
    condition = contains([
      formatdate("YYYY-MM-01'T'00:00:00Z", timestamp()),
      formatdate("YYYY-MM-01'T'00:00:00Z", timeadd(timestamp(), "-10m")),
    ], azurerm_consumption_budget_subscription.monthly.time_period[0].start_date)
    error_message = "The budget does not start on the first day of this month."
  }
}

run "only_the_allowed_addresses_over_https" {
  assert {
    condition     = azurerm_container_app.api.ingress[0].external_enabled == true
    error_message = "The backend cannot be reached from outside."
  }
  assert {
    # Null is the value of the provider, false.
    condition     = !coalesce(azurerm_container_app.api.ingress[0].allow_insecure_connections, false)
    error_message = "The backend accepts HTTP."
  }
  assert {
    condition     = !contains(["tcp"], coalesce(azurerm_container_app.api.ingress[0].transport, "auto"))
    error_message = "The backend accepts TCP without HTTPS."
  }
  assert {
    condition     = join(" ", sort(azurerm_container_app.api.ingress[0].ip_security_restriction[*].ip_address_range)) == "192.0.2.0/24 192.0.2.7/32"
    error_message = "The rules are not one for each allowed address."
  }
  assert {
    condition     = alltrue([for rule in azurerm_container_app.api.ingress[0].ip_security_restriction : rule.action == "Allow"])
    error_message = "A rule is not Allow."
  }
}

run "smallest_budget" {
  command = plan
  variables {
    monthly_budget = 1
  }
}

run "budget_of_a_half" {
  command = plan
  variables {
    monthly_budget = 0.5
  }
  expect_failures = [var.monthly_budget]
}

run "budget_of_zero" {
  command = plan
  variables {
    monthly_budget = 0
  }
  expect_failures = [var.monthly_budget]
}

run "budget_below_zero" {
  command = plan
  variables {
    monthly_budget = -1
  }
  expect_failures = [var.monthly_budget]
}

run "email_without_at" {
  command = plan
  variables {
    budget_email = "budget.example.com"
  }
  expect_failures = [var.budget_email]
}

run "no_address" {
  command = plan
  variables {
    allowed_addresses = []
  }
  expect_failures = [var.allowed_addresses]
}

run "ipv6_range" {
  command = plan
  variables {
    allowed_addresses = ["2001:db8::/32"]
  }
  expect_failures = [var.allowed_addresses]
}

run "one_ipv6_address" {
  command = plan
  variables {
    allowed_addresses = ["2001:db8::1/128"]
  }
  expect_failures = [var.allowed_addresses]
}

run "ipv6_after_a_good_one" {
  command = plan
  variables {
    allowed_addresses = ["192.0.2.7/32", "2001:db8::1/128"]
  }
  expect_failures = [var.allowed_addresses]
}

run "range_of_512_addresses" {
  command = plan
  variables {
    allowed_addresses = ["192.0.2.0/23"]
  }
  expect_failures = [var.allowed_addresses]
}

run "large_range_after_a_good_one" {
  command = plan
  variables {
    allowed_addresses = ["192.0.2.0/24", "192.0.0.0/16"]
  }
  expect_failures = [var.allowed_addresses]
}

run "everybody" {
  command = plan
  variables {
    allowed_addresses = ["0.0.0.0/0"]
  }
  expect_failures = [var.allowed_addresses]
}

run "everybody_in_two_halves" {
  command = plan
  variables {
    allowed_addresses = ["0.0.0.0/1", "128.0.0.0/1"]
  }
  expect_failures = [var.allowed_addresses]
}
