# What the backend and Azure would refuse only later, or what a variable says in its message. Plan only, all simulated.
mock_provider "azurerm" {
  mock_data "azurerm_client_config" {
    defaults = {
      object_id = "00000000-0000-0000-0000-000000000000"
      tenant_id = "00000000-0000-0000-0000-000000000000"
    }
  }
}

mock_provider "random" {}

variables {
  subscription_id   = "00000000-0000-0000-0000-000000000000"
  image             = "registry.example.com/northgate-api@sha256:0000000000000000000000000000000000000000000000000000000000000000"
  login_issuer      = "https://login.example.com/northgate"
  login_audience    = "northgate-api"
  monthly_budget    = 25
  budget_email      = "budget@example.com"
  allowed_addresses = ["192.0.2.7/32"]
}

run "address_without_a_mask" {
  command         = plan
  expect_failures = [var.allowed_addresses]
  variables {
    allowed_addresses = ["192.0.2.7"]
  }
}

run "text_that_is_no_address" {
  command         = plan
  expect_failures = [var.allowed_addresses]
  variables {
    allowed_addresses = ["192.0.2.300/32"]
  }
}

run "image_with_a_tag_only" {
  command         = plan
  expect_failures = [var.image]
  variables {
    image = "registry.example.com/northgate-api:latest"
  }
}

run "email_with_nothing_before_the_at" {
  command         = plan
  expect_failures = [var.budget_email]
  variables {
    budget_email = "@example.com"
  }
}

# The names that are unique in all of Azure have limits of length.
run "names_fit" {
  command = plan

  assert {
    condition     = length(azurerm_key_vault.main.name) <= 24 && can(regex("^[a-z][a-z0-9-]*[a-z0-9]$", azurerm_key_vault.main.name))
    error_message = "Azure refuses the name of the Key Vault."
  }
  assert {
    condition     = length(azurerm_postgresql_flexible_server.db.name) <= 63
    error_message = "Azure refuses the name of the server."
  }
}
