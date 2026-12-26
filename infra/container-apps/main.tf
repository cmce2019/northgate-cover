# The backend in Azure (ADR-009): everything except the storage of the state, which is in ../bootstrap.

provider "azurerm" {
  features {
    # Without it Azure keeps the logs and the name for 14 days, and creating them again in another region can fail.
    log_analytics_workspace {
      permanently_delete_on_destroy = true
    }
  }
  subscription_id = var.subscription_id
}

data "azurerm_client_config" "current" {}

locals {
  tags = { project = "northgate" }
  # In the names of the server, Key Vault and the logs, which Azure keeps for a while after deleting them.
  suffix = substr(sha256("${var.subscription_id} ${terraform_data.created.input}"), 0, 8)
  # Azure creates this second group for the environment, and bills in it the load balancer and an address.
  platform_group = "northgate-container-apps-platform"
}

# The time of the creation: a new one, without the old state, has new names.
resource "terraform_data" "created" {
  input = plantimestamp()

  lifecycle {
    ignore_changes = [input]
  }
}

resource "azurerm_resource_group" "main" {
  name     = "northgate-container-apps"
  location = var.location
  tags     = local.tags
}

# It only warns: it stops nothing. On the subscription, because it counts both groups of the environment.
resource "azurerm_consumption_budget_subscription" "monthly" {
  # Names are unique in a subscription.
  name            = "northgate-container-apps"
  subscription_id = "/subscriptions/${var.subscription_id}"
  amount          = var.monthly_budget
  time_grain      = "Monthly"

  filter {
    dimension {
      name   = "ResourceGroupName"
      values = [azurerm_resource_group.main.name, local.platform_group]
    }
  }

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
