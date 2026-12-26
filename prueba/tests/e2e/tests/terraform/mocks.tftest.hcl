# Azure and the passwords, simulated. infra.ts puts this text before the runs of each file of container-apps.
# The values that the provider checks need the form of a real one.
mock_provider "azurerm" {
  mock_data "azurerm_client_config" {
    defaults = {
      client_id       = "00000000-0000-0000-0000-000000000000"
      object_id       = "00000000-0000-0000-0000-000000000000"
      subscription_id = "00000000-0000-0000-0000-000000000000"
      tenant_id       = "00000000-0000-0000-0000-000000000000"
    }
  }
  mock_data "azurerm_subscription" {
    defaults = {
      id              = "/subscriptions/00000000-0000-0000-0000-000000000000"
      subscription_id = "00000000-0000-0000-0000-000000000000"
      tenant_id       = "00000000-0000-0000-0000-000000000000"
    }
  }
  mock_resource "azurerm_resource_group" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/verifier"
    }
  }
  mock_resource "azurerm_virtual_network" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/verifier/providers/Microsoft.Network/virtualNetworks/verifier"
    }
  }
  mock_resource "azurerm_subnet" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/verifier/providers/Microsoft.Network/virtualNetworks/verifier/subnets/verifier"
    }
  }
  mock_resource "azurerm_network_security_group" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/verifier/providers/Microsoft.Network/networkSecurityGroups/verifier"
    }
  }
  mock_resource "azurerm_private_dns_zone" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/verifier/providers/Microsoft.Network/privateDnsZones/verifier.postgres.database.azure.com"
    }
  }
  mock_resource "azurerm_postgresql_flexible_server" {
    defaults = {
      id   = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/verifier/providers/Microsoft.DBforPostgreSQL/flexibleServers/verifier"
      fqdn = "verifier.postgres.database.azure.com"
    }
  }
  mock_resource "azurerm_key_vault" {
    defaults = {
      id        = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/verifier/providers/Microsoft.KeyVault/vaults/verifier"
      vault_uri = "https://verifier.vault.azure.net/"
    }
  }
  mock_resource "azurerm_user_assigned_identity" {
    defaults = {
      id           = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/verifier/providers/Microsoft.ManagedIdentity/userAssignedIdentities/other"
      client_id    = "00000000-0000-0000-0000-000000000000"
      principal_id = "00000000-0000-0000-0000-000000000000"
      tenant_id    = "00000000-0000-0000-0000-000000000000"
    }
  }
  mock_resource "azurerm_log_analytics_workspace" {
    defaults = {
      id           = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/verifier/providers/Microsoft.OperationalInsights/workspaces/verifier"
      workspace_id = "00000000-0000-0000-0000-000000000000"
    }
  }
  mock_resource "azurerm_container_app_environment" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/verifier/providers/Microsoft.App/managedEnvironments/verifier"
    }
  }
  mock_resource "azurerm_container_app" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/verifier/providers/Microsoft.App/containerApps/verifier"
    }
  }
  mock_resource "azurerm_container_app_job" {
    defaults = {
      id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/verifier/providers/Microsoft.App/jobs/verifier"
    }
  }
}

mock_provider "random" {}

# Different for each one, so that a test sees which one is used.
override_resource {
  target = azurerm_user_assigned_identity.api
  values = {
    id           = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/verifier/providers/Microsoft.ManagedIdentity/userAssignedIdentities/verifier-api"
    principal_id = "00000000-0000-0000-0000-00000000000a"
  }
}

override_resource {
  target = azurerm_user_assigned_identity.migrations
  values = {
    id           = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/verifier/providers/Microsoft.ManagedIdentity/userAssignedIdentities/verifier-migrations"
    principal_id = "00000000-0000-0000-0000-00000000000b"
  }
}

# The version is not the one at the end of the ID, so that a test sees which one is used.
override_resource {
  target = azurerm_key_vault_secret.db_owner
  values = {
    id                      = "https://verifier.vault.azure.net/secrets/verifier-owner/00000000000000000000000000000001"
    versionless_id          = "https://verifier.vault.azure.net/secrets/verifier-owner"
    version                 = "00000000000000000000000000000002"
    resource_id             = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/verifier/providers/Microsoft.KeyVault/vaults/verifier/secrets/verifier-owner/versions/00000000000000000000000000000001"
    resource_versionless_id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/verifier/providers/Microsoft.KeyVault/vaults/verifier/secrets/verifier-owner"
  }
}

override_resource {
  target = azurerm_key_vault_secret.db_app
  values = {
    id                      = "https://verifier.vault.azure.net/secrets/verifier-app/00000000000000000000000000000001"
    versionless_id          = "https://verifier.vault.azure.net/secrets/verifier-app"
    version                 = "00000000000000000000000000000003"
    resource_id             = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/verifier/providers/Microsoft.KeyVault/vaults/verifier/secrets/verifier-app/versions/00000000000000000000000000000001"
    resource_versionless_id = "/subscriptions/00000000-0000-0000-0000-000000000000/resourceGroups/verifier/providers/Microsoft.KeyVault/vaults/verifier/secrets/verifier-app"
  }
}
