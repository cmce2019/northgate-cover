# Azure, simulated, for aks. The IDs that the provider checks need the form of a real one.
mock_provider "azurerm" {
  # Different for each one, so that a test sees which one is used.
  mock_data "azurerm_client_config" {
    defaults = {
      client_id       = "00000000-0000-0000-0000-00000000000e"
      object_id       = "00000000-0000-0000-0000-00000000000d"
      subscription_id = "00000000-0000-0000-0000-000000000000"
      tenant_id       = "00000000-0000-0000-0000-00000000000c"
    }
  }
  mock_resource "azurerm_resource_group" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/verifier"
    }
  }
  mock_resource "azurerm_kubernetes_cluster" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/verifier/providers/Microsoft.ContainerService/managedClusters/verifier"
    }
  }
  mock_resource "azurerm_log_analytics_workspace" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/verifier/providers/Microsoft.OperationalInsights/workspaces/verifier"
    }
  }
  mock_resource "azurerm_monitor_data_collection_rule" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/verifier/providers/Microsoft.Insights/dataCollectionRules/verifier"
    }
  }
}
