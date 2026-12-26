# The backend in Azure (ADR-009): everything except the storage of the state, which is in ../bootstrap.

provider "azurerm" {
  features {}
  subscription_id = var.subscription_id
}

data "azurerm_client_config" "current" {}

locals {
  tags = { project = "northgate" }
  # The names of the server and of the Key Vault are unique in all of Azure.
  suffix = substr(sha256(var.subscription_id), 0, 8)
}

resource "azurerm_resource_group" "main" {
  name     = "northgate-container-apps"
  location = var.location
  tags     = local.tags
}

# It only warns: it stops nothing.
resource "azurerm_consumption_budget_resource_group" "monthly" {
  name              = "northgate-monthly"
  resource_group_id = azurerm_resource_group.main.id
  amount            = var.monthly_budget
  time_grain        = "Monthly"

  # Azure wants the first day of a month, and not an old one for a new budget.
  time_period {
    start_date = formatdate("YYYY-MM-01'T'00:00:00Z", plantimestamp())
  }

  dynamic "notification" {
    for_each = [50, 80, 100]
    content {
      threshold      = notification.value
      operator       = "GreaterThanOrEqualTo"
      threshold_type = "Actual"
      contact_emails = [var.budget_email]
    }
  }

  lifecycle {
    # The month of the first apply stays.
    ignore_changes = [time_period]
  }
}
