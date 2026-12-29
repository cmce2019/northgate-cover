# The logs of the API of production in Log Analytics (LOGS.md). Without `logs` none of this exists, so nothing of it can
# stop the creation of the cluster.

resource "azurerm_log_analytics_workspace" "logs" {
  count               = var.logs ? 1 : 0
  name                = "northgate-aks"
  resource_group_name = azurerm_resource_group.aks.name
  location            = azurerm_resource_group.aks.location
  sku                 = "PerGB2018"
  retention_in_days   = 30
  daily_quota_gb      = 0.5
  tags                = local.tags

  lifecycle {
    # So the cluster lets go of the workspace before it is deleted. Without it Terraform deletes it first.
    create_before_destroy = true
  }
}

resource "azurerm_monitor_data_collection_rule" "logs" {
  count = var.logs ? 1 : 0
  # The form of the name that Azure uses for the rule of a cluster.
  name                = "MSCI-${var.location}-northgate"
  resource_group_name = azurerm_resource_group.aks.name
  location            = azurerm_resource_group.aks.location
  kind                = "Linux"
  tags                = local.tags

  destinations {
    log_analytics {
      name                  = "workspace"
      workspace_resource_id = azurerm_log_analytics_workspace.logs[0].id
    }
  }

  data_sources {
    extension {
      name           = "ContainerInsightsExtension"
      extension_name = "ContainerInsights"
      streams        = ["Microsoft-ContainerLogV2"]
      extension_json = jsonencode({
        dataCollectionSettings = {
          interval               = "1m"
          namespaceFilteringMode = "Off"
          enableContainerLogV2   = true
        }
      })
    }
  }

  data_flow {
    streams      = ["Microsoft-ContainerLogV2"]
    destinations = ["workspace"]
    # Here, because the namespaces of extension_json do not count for this stream. Azure filters before it stores a line.
    transform_kql = "source | where PodNamespace == 'northgate-prod' and ContainerName == 'api'"
  }
}

# Without it the collector runs and sends nothing.
resource "azurerm_monitor_data_collection_rule_association" "logs" {
  count                   = var.logs ? 1 : 0
  name                    = "ContainerInsightsExtension"
  target_resource_id      = azurerm_kubernetes_cluster.aks.id
  data_collection_rule_id = azurerm_monitor_data_collection_rule.logs[0].id
}
