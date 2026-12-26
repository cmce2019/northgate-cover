run "database_is_private" {
  assert {
    # Null is the value of the provider, true.
    condition     = azurerm_postgresql_flexible_server.db.public_network_access_enabled == false
    error_message = "The database has public access."
  }
  assert {
    condition = length([for s in local.verifier.azurerm_subnet : s if s.id == azurerm_postgresql_flexible_server.db.delegated_subnet_id
      && try(s.delegation[0].service_delegation[0].name, "") == "Microsoft.DBforPostgreSQL/flexibleServers"
      && try(tonumber(split("/", s.address_prefixes[0])[1]), 32) <= 28
    ]) == 1
    error_message = "The database is not in a subnet of /28 or larger, delegated to Microsoft.DBforPostgreSQL/flexibleServers."
  }
  assert {
    condition = length(local.verifier.azurerm_private_dns_zone) == 1 && alltrue([for z in local.verifier.azurerm_private_dns_zone :
      z.id == azurerm_postgresql_flexible_server.db.private_dns_zone_id
      && endswith(z.name, ".postgres.database.azure.com")
      && z.name != "${azurerm_postgresql_flexible_server.db.name}.postgres.database.azure.com"
    ])
    error_message = "The database has no private zone that ends in .postgres.database.azure.com, or the zone has the name of the server."
  }
  assert {
    condition = length([for l in local.verifier.azurerm_private_dns_zone_virtual_network_link : l
      if l.private_dns_zone_id == azurerm_postgresql_flexible_server.db.private_dns_zone_id && endswith(l.virtual_network_id, "/virtualNetworks/verifier")
    ]) == 1
    error_message = "The private zone is not linked to the network."
  }
}

run "connections_check_the_certificate_and_the_name" {
  assert {
    condition     = local.verifier_api_url == "jdbc:postgresql://verifier.postgres.database.azure.com:5432/northgate?sslmode=verify-full&sslfactory=org.postgresql.ssl.DefaultJavaSSLFactory"
    error_message = "The backend connects with another address: ${local.verifier_api_url}"
  }
  assert {
    condition     = try(local.verifier_job_env.SPRING_FLYWAY_URL.value, "none") == "jdbc:postgresql://verifier.postgres.database.azure.com:5432/northgate?sslmode=verify-full&sslfactory=org.postgresql.ssl.DefaultJavaSSLFactory&logServerErrorDetail=false"
    error_message = "The migrations connect with another address: ${try(local.verifier_job_env.SPRING_FLYWAY_URL.value, "none")}"
  }
}

run "each_password_only_from_key_vault" {
  assert {
    condition     = try(local.verifier_api_env.DB_USER.value, "") == "northgate_app"
    error_message = "The backend is not northgate_app."
  }
  assert {
    condition     = azurerm_postgresql_flexible_server.db.administrator_login == "northgate" && try(local.verifier_job_env.DB_USER.value, "") == "northgate"
    error_message = "The migrations are not the owner, northgate."
  }
  assert {
    condition     = jsonencode(local.verifier_api_passwords) == jsonencode({ DB_PASSWORD = "app" })
    error_message = "The backend does not have only its own password, from Key Vault with its identity: ${jsonencode(local.verifier_api_passwords)}"
  }
  assert {
    condition     = jsonencode(local.verifier_job_passwords) == jsonencode({ DB_APP_PASSWORD = "app", DB_PASSWORD = "owner" })
    error_message = "The migrations do not have the two passwords, from Key Vault with their identity: ${jsonencode(local.verifier_job_passwords)}"
  }
  assert {
    condition     = nonsensitive(length(azurerm_container_app.api.secret)) == 1 && nonsensitive(length(azurerm_container_app_job.migrations.secret)) == 2
    error_message = "The backend has more than one secret, or the migrations more than two."
  }
  assert {
    condition     = nonsensitive(azurerm_postgresql_flexible_server.db.administrator_password == null) && coalesce(azurerm_postgresql_flexible_server.db.administrator_password_wo_version, 0) >= 1
    error_message = "The password of the owner is in the state, or it has no version and cannot be changed."
  }
  assert {
    condition = alltrue([for s in [azurerm_key_vault_secret.db_owner, azurerm_key_vault_secret.db_app] :
      nonsensitive(s.value == null) && coalesce(s.value_wo_version, 0) >= 1
    ])
    error_message = "A secret of Key Vault is in the state, or it has no version and cannot be changed."
  }
}

# Without a version, Azure reads a new password up to 30 minutes later. With .id, the plan does not show the new one.
run "each_password_has_its_exact_version" {
  assert {
    condition     = join(" ", nonsensitive(azurerm_container_app.api.secret)[*].key_vault_secret_id) == "${azurerm_key_vault_secret.db_app.versionless_id}/${azurerm_key_vault_secret.db_app.version}"
    error_message = "The backend does not name the version of its secret."
  }
  assert {
    condition = sort(nonsensitive(azurerm_container_app_job.migrations.secret)[*].key_vault_secret_id) == sort([
      "${azurerm_key_vault_secret.db_app.versionless_id}/${azurerm_key_vault_secret.db_app.version}",
      "${azurerm_key_vault_secret.db_owner.versionless_id}/${azurerm_key_vault_secret.db_owner.version}",
    ])
    error_message = "The migrations do not name the version of each secret."
  }
}

run "each_identity_reads_only_its_passwords" {
  assert {
    condition     = length(local.verifier.azurerm_key_vault) == 1 && alltrue([for v in local.verifier.azurerm_key_vault : v.rbac_authorization_enabled && try(length(v.access_policy), 0) == 0])
    error_message = "Key Vault does not give its permissions by role."
  }
  assert {
    condition     = azurerm_container_app.api.identity[0].type == "UserAssigned" && join(" ", azurerm_container_app.api.identity[0].identity_ids) == azurerm_user_assigned_identity.api.id
    error_message = "The backend does not have only its own identity."
  }
  assert {
    condition     = azurerm_container_app_job.migrations.identity[0].type == "UserAssigned" && join(" ", azurerm_container_app_job.migrations.identity[0].identity_ids) == azurerm_user_assigned_identity.migrations.id
    error_message = "The migrations do not have only their own identity."
  }
  assert {
    condition     = join(", ", local.verifier_api_roles) == "Key Vault Secrets User on app"
    error_message = "The identity of the backend can do something else: ${jsonencode(local.verifier_api_roles)}"
  }
  assert {
    condition     = join(", ", local.verifier_job_roles) == "Key Vault Secrets User on app, Key Vault Secrets User on owner"
    error_message = "The identity of the migrations can do something else: ${jsonencode(local.verifier_job_roles)}"
  }
}
