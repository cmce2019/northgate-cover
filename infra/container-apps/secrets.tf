# Two passwords, one for the owner of the tables and one for the backend. Both are only in Key Vault: ephemeral values
# and write-only arguments stay out of the state and the plan.

locals {
  # Raise it to change both passwords on purpose: see ../README.md.
  password_version = 1
}

resource "azurerm_key_vault" "main" {
  name                       = "kv-northgate-${local.suffix}"
  resource_group_name        = azurerm_resource_group.main.name
  location                   = azurerm_resource_group.main.location
  tenant_id                  = data.azurerm_client_config.current.tenant_id
  sku_name                   = "standard"
  rbac_authorization_enabled = true
  # Easy to delete: the shortest time, and no protection against purging.
  soft_delete_retention_days = 7
  purge_protection_enabled   = false
  tags                       = local.tags
}

# Who applies writes the passwords, so that person can also read them.
resource "azurerm_role_assignment" "applier" {
  scope                = azurerm_key_vault.main.id
  role_definition_name = "Key Vault Secrets Officer"
  principal_id         = data.azurerm_client_config.current.object_id
}

# Azure wants three kinds of characters.
ephemeral "random_password" "db_owner" {
  length      = 32
  special     = false
  min_lower   = 1
  min_upper   = 1
  min_numeric = 1
}

ephemeral "random_password" "db_app" {
  length      = 32
  special     = false
  min_lower   = 1
  min_upper   = 1
  min_numeric = 1
}

resource "azurerm_key_vault_secret" "db_owner" {
  name             = "db-owner-password"
  key_vault_id     = azurerm_key_vault.main.id
  value_wo         = ephemeral.random_password.db_owner.result
  value_wo_version = local.password_version
  tags             = local.tags

  depends_on = [azurerm_role_assignment.applier]
}

resource "azurerm_key_vault_secret" "db_app" {
  name             = "db-app-password"
  key_vault_id     = azurerm_key_vault.main.id
  value_wo         = ephemeral.random_password.db_app.result
  value_wo_version = local.password_version
  tags             = local.tags

  depends_on = [azurerm_role_assignment.applier]
}

# The password that PostgreSQL gets is the one that Key Vault has, not the random one, which is new in each run.
ephemeral "azurerm_key_vault_secret" "db_owner" {
  name         = azurerm_key_vault_secret.db_owner.name
  key_vault_id = azurerm_key_vault_secret.db_owner.key_vault_id
  # Unknown until the secret exists, so Terraform does not ask for it before: an apply that stopped can run again.
  version = azurerm_key_vault_secret.db_owner.version
}
