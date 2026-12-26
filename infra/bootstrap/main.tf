# The storage of the state of ../container-apps. In a resource group of its own, so it stays when the rest is deleted.
# Its own state is a local file of the person who applies it.

provider "azurerm" {
  features {}
  subscription_id = var.subscription_id
  # The storage has no shared key: the provider uses Entra ID too.
  storage_use_azuread = true
}

locals {
  tags = { project = "northgate" }
  # The name of a storage account is unique in all of Azure.
  suffix = substr(sha256(var.subscription_id), 0, 8)
}

resource "azurerm_resource_group" "state" {
  name     = "northgate-state"
  location = var.location
  tags     = local.tags

  lifecycle {
    prevent_destroy = true
  }
}

resource "azurerm_storage_account" "state" {
  name                     = "stnorthgate${local.suffix}"
  resource_group_name      = azurerm_resource_group.state.name
  location                 = azurerm_resource_group.state.location
  account_tier             = "Standard"
  account_replication_type = "LRS"
  min_tls_version          = "TLS1_2"

  # Nobody reads without a login, and the only login is Entra ID.
  allow_nested_items_to_be_public = false
  shared_access_key_enabled       = false
  default_to_oauth_authentication = true
  local_user_enabled              = false

  blob_properties {
    versioning_enabled = true

    delete_retention_policy {
      days = 7
    }
    container_delete_retention_policy {
      days = 7
    }
  }

  tags = local.tags

  lifecycle {
    prevent_destroy = true
  }
}

resource "azurerm_storage_container" "state" {
  name                  = "tfstate"
  storage_account_id    = azurerm_storage_account.state.id
  container_access_type = "private"

  lifecycle {
    prevent_destroy = true
  }
}
