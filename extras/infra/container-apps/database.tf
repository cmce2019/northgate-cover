resource "azurerm_postgresql_flexible_server" "db" {
  name                = "psql-northgate-${local.suffix}"
  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location
  version             = "18"
  sku_name            = "B_Standard_B1ms"
  storage_mb          = 32768

  # Only the network reaches it.
  public_network_access_enabled = false
  delegated_subnet_id           = azurerm_subnet.database.id
  private_dns_zone_id           = azurerm_private_dns_zone.database.id

  administrator_login               = "northgate"
  administrator_password_wo         = ephemeral.azurerm_key_vault_secret.db_owner.value
  administrator_password_wo_version = local.password_version

  tags = local.tags

  lifecycle {
    # Azure chooses it.
    ignore_changes = [zone]
  }

  depends_on = [azurerm_private_dns_zone_virtual_network_link.database]
}

# The migrations create this extension. Azure allows only the ones of this list.
resource "azurerm_postgresql_flexible_server_configuration" "extensions" {
  name      = "azure.extensions"
  server_id = azurerm_postgresql_flexible_server.db.id
  value     = "PG_TRGM"
}

resource "azurerm_postgresql_flexible_server_database" "northgate" {
  name      = "northgate"
  server_id = azurerm_postgresql_flexible_server.db.id
}
