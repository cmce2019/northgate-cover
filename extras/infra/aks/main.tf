# A temporary cluster (ADR-008). Its state is in the storage of ../bootstrap.

provider "azurerm" {
  features {
    # Without it Azure keeps deleted logs for 14 more days (LOGS.md).
    log_analytics_workspace {
      permanently_delete_on_destroy = true
    }
  }
  subscription_id = var.subscription_id
}

data "azurerm_client_config" "current" {}

locals {
  tags = { project = "northgate" }
  # Azure creates this second group for the machine of the cluster. The budget names it without reading the cluster.
  node_group = "northgate-aks-nodes"
}

resource "azurerm_resource_group" "aks" {
  name     = "northgate-aks"
  location = var.location
  tags     = local.tags
}

resource "azurerm_kubernetes_cluster" "aks" {
  name                = "northgate"
  resource_group_name = azurerm_resource_group.aks.name
  location            = azurerm_resource_group.aks.location
  node_resource_group = local.node_group
  dns_prefix          = "northgate"
  kubernetes_version  = var.kubernetes_version
  sku_tier            = "Free"
  tags                = local.tags

  identity {
    type = "SystemAssigned"
  }

  # The collector of logs.tf. Without a workspace, so without `logs`, there is no such block.
  dynamic "oms_agent" {
    for_each = azurerm_log_analytics_workspace.logs
    content {
      log_analytics_workspace_id      = oms_agent.value.id
      msi_auth_for_monitoring_enabled = true
    }
  }

  # Only logins of Entra ID, and the roles of Azure say what each one can do.
  local_account_disabled = true
  azure_active_directory_role_based_access_control {
    azure_rbac_enabled = true
    tenant_id          = data.azurerm_client_config.current.tenant_id
  }

  # Azure adds the address that the cluster itself uses to go out.
  api_server_access_profile {
    authorized_ip_ranges = var.allowed_addresses
  }
  # It would run commands from outside the allowed addresses.
  run_command_enabled = false

  network_profile {
    network_plugin      = "azure"
    network_plugin_mode = "overlay"
    network_data_plane  = "cilium"
    network_policy      = "cilium"
    load_balancer_sku   = "standard"
  }

  # One machine, and nothing adds another: the quota has no room for it.
  default_node_pool {
    name                 = "system"
    vm_size              = var.machine_type
    node_count           = 1
    auto_scaling_enabled = false
    os_disk_size_gb      = 64
    max_pods             = 60
    # What Azure sets by itself: without it, each later plan wants to remove it. No upgrade uses it here.
    upgrade_settings {
      max_surge = "10%"
    }
  }
  node_provisioning_profile {
    mode               = "Manual"
    default_node_pools = "None"
  }
  # An update needs one more machine. To update, delete the cluster and create it again.
  node_os_upgrade_channel = "None"
}

# It only warns: it stops nothing. It does not depend on the cluster, so Azure can refuse one of them.
resource "azurerm_consumption_budget_subscription" "monthly" {
  # Names are unique in a subscription.
  name            = "northgate-aks"
  subscription_id = "/subscriptions/${var.subscription_id}"
  amount          = var.monthly_budget
  time_grain      = "Monthly"

  filter {
    dimension {
      name   = "ResourceGroupName"
      values = [azurerm_resource_group.aks.name, local.node_group]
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
