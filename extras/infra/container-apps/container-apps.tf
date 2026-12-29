locals {
  # verify-full checks the certificate and the name of the server. The factory uses the authorities of Java.
  jdbc_url = "jdbc:postgresql://${azurerm_postgresql_flexible_server.db.fqdn}:5432/${azurerm_postgresql_flexible_server_database.northgate.name}?sslmode=verify-full&sslfactory=org.postgresql.ssl.DefaultJavaSSLFactory"
}

resource "azurerm_user_assigned_identity" "api" {
  name                = "northgate-api"
  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location
  tags                = local.tags
}

resource "azurerm_user_assigned_identity" "migrations" {
  name                = "northgate-migrations"
  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location
  tags                = local.tags
}

# Each identity reads only its secrets, not the whole Key Vault.
resource "azurerm_role_assignment" "api_reads_app" {
  scope                = azurerm_key_vault_secret.db_app.resource_versionless_id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_user_assigned_identity.api.principal_id
  principal_type       = "ServicePrincipal"
}

resource "azurerm_role_assignment" "migrations_reads_owner" {
  scope                = azurerm_key_vault_secret.db_owner.resource_versionless_id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_user_assigned_identity.migrations.principal_id
  principal_type       = "ServicePrincipal"
}

resource "azurerm_role_assignment" "migrations_reads_app" {
  scope                = azurerm_key_vault_secret.db_app.resource_versionless_id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_user_assigned_identity.migrations.principal_id
  principal_type       = "ServicePrincipal"
}

resource "azurerm_log_analytics_workspace" "main" {
  name                = "northgate-${local.suffix}"
  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location
  sku                 = "PerGB2018"
  retention_in_days   = 30
  daily_quota_gb      = 0.5
  tags                = local.tags
}

resource "azurerm_container_app_environment" "main" {
  name                       = "northgate"
  resource_group_name        = azurerm_resource_group.main.name
  location                   = azurerm_resource_group.main.location
  infrastructure_subnet_id   = azurerm_subnet.apps.id
  logs_destination           = "log-analytics"
  log_analytics_workspace_id = azurerm_log_analytics_workspace.main.id
  # Azure creates this group. Without a name here, a later plan would replace the environment.
  infrastructure_resource_group_name = local.platform_group
  tags                               = local.tags

  workload_profile {
    name                  = "Consumption"
    workload_profile_type = "Consumption"
  }
}

resource "azurerm_container_app" "api" {
  name                         = "northgate-api"
  resource_group_name          = azurerm_resource_group.main.name
  container_app_environment_id = azurerm_container_app_environment.main.id
  workload_profile_name        = "Consumption"
  revision_mode                = "Single"
  tags                         = local.tags

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.api.id]
  }

  # The exact version: without one, Azure reads a new password up to 30 minutes later. Not .id, whose change the plan
  # does not show.
  secret {
    name                = "db-password"
    identity            = azurerm_user_assigned_identity.api.id
    key_vault_secret_id = "${azurerm_key_vault_secret.db_app.versionless_id}/${azurerm_key_vault_secret.db_app.version}"
  }

  ingress {
    external_enabled           = true
    allow_insecure_connections = false
    target_port                = 8080
    transport                  = "auto"

    traffic_weight {
      latest_revision = true
      percentage      = 100
    }

    # With Allow rules, every other address is refused.
    dynamic "ip_security_restriction" {
      for_each = var.allowed_addresses
      content {
        name             = "allowed-${ip_security_restriction.key}"
        ip_address_range = ip_security_restriction.value
        action           = "Allow"
      }
    }
  }

  template {
    min_replicas = 1
    max_replicas = 2

    container {
      name   = "api"
      image  = var.image
      cpu    = 0.5
      memory = "1Gi"

      env {
        name  = "SPRING_DATASOURCE_URL"
        value = local.jdbc_url
      }
      # The login: the issuer and the audience of its tokens, and where its keys are. Entra ID has the keys next to the
      # issuer, without its version.
      env {
        name  = "OIDC_ISSUER_URI"
        value = var.login_issuer
      }
      env {
        name  = "OIDC_AUDIENCE"
        value = var.login_audience
      }
      env {
        name  = "OIDC_JWK_SET_URI"
        value = "${trimsuffix(var.login_issuer, "/v2.0")}/discovery/v2.0/keys"
      }
      env {
        name  = "DB_USER"
        value = "northgate_app"
      }
      env {
        name        = "DB_PASSWORD"
        secret_name = "db-password"
      }
      # A new password alone starts no new revision of the backend. A new variable does.
      env {
        name  = "SECRETS_VERSION"
        value = tostring(local.password_version)
      }
      # The job of the migrations runs them: this user cannot change a table.
      env {
        name  = "SPRING_FLYWAY_ENABLED"
        value = "false"
      }

      # Up to 4 minutes to start, then restart. Azure wants a delay of at least 1 second and at most 10 failures.
      startup_probe {
        transport               = "HTTP"
        port                    = 8080
        path                    = "/api/v1/health/liveness"
        initial_delay           = 1
        interval_seconds        = 24
        timeout                 = 5
        failure_count_threshold = 10
      }
      liveness_probe {
        transport     = "HTTP"
        port          = 8080
        path          = "/api/v1/health/liveness"
        initial_delay = 1
        timeout       = 5
      }
      readiness_probe {
        transport     = "HTTP"
        port          = 8080
        path          = "/api/v1/health/readiness"
        initial_delay = 1
        timeout       = 5
      }
    }
  }

  depends_on = [azurerm_role_assignment.api_reads_app]
}

# A person starts it, before the backend can work and after each version with a new migration.
resource "azurerm_container_app_job" "migrations" {
  name                         = "northgate-migrations"
  resource_group_name          = azurerm_resource_group.main.name
  location                     = azurerm_resource_group.main.location
  container_app_environment_id = azurerm_container_app_environment.main.id
  workload_profile_name        = "Consumption"
  replica_timeout_in_seconds   = 600
  replica_retry_limit          = 0
  tags                         = local.tags

  manual_trigger_config {
    parallelism              = 1
    replica_completion_count = 1
  }

  identity {
    type         = "UserAssigned"
    identity_ids = [azurerm_user_assigned_identity.migrations.id]
  }

  secret {
    name                = "db-owner-password"
    identity            = azurerm_user_assigned_identity.migrations.id
    key_vault_secret_id = "${azurerm_key_vault_secret.db_owner.versionless_id}/${azurerm_key_vault_secret.db_owner.version}"
  }
  secret {
    name                = "db-app-password"
    identity            = azurerm_user_assigned_identity.migrations.id
    key_vault_secret_id = "${azurerm_key_vault_secret.db_app.versionless_id}/${azurerm_key_vault_secret.db_app.version}"
  }

  template {
    container {
      name   = "migrations"
      image  = var.image
      cpu    = 0.5
      memory = "1Gi"
      # The entrypoint and the variables of the service migrations of compose.yaml.
      command = [
        "java", "-XX:MaxRAMPercentage=70", "-Dloader.main=com.northgate.app.Migrations", "-cp", "app.jar",
        "org.springframework.boot.loader.launch.PropertiesLauncher",
      ]

      env {
        name  = "DB_HOST"
        value = azurerm_postgresql_flexible_server.db.fqdn
      }
      env {
        name  = "DB_USER"
        value = azurerm_postgresql_flexible_server.db.administrator_login
      }
      env {
        name        = "DB_PASSWORD"
        secret_name = "db-owner-password"
      }
      env {
        name        = "DB_APP_PASSWORD"
        secret_name = "db-app-password"
      }
      env {
        # Without the detail, an error does not put a rejected row into the log.
        name  = "SPRING_FLYWAY_URL"
        value = "${local.jdbc_url}&logServerErrorDetail=false"
      }
    }
  }

  # The first step of ../README.md targets this job. The extension, because the migrations create pg_trgm, and the role of
  # the backend, because it can take 10 minutes to work and the last step needs it.
  depends_on = [
    azurerm_role_assignment.api_reads_app,
    azurerm_role_assignment.migrations_reads_owner,
    azurerm_role_assignment.migrations_reads_app,
    azurerm_postgresql_flexible_server_configuration.extensions,
  ]
}
