run "database" {
  assert {
    condition     = azurerm_postgresql_flexible_server.db.version == "18" && azurerm_postgresql_flexible_server.db.sku_name == "B_Standard_B1ms" && azurerm_postgresql_flexible_server.db.storage_mb == 32768
    error_message = "The server is not PostgreSQL 18, B_Standard_B1ms with 32 GB."
  }
  assert {
    condition     = azurerm_postgresql_flexible_server.db.location == "spaincentral"
    error_message = "The location is not spaincentral when nobody gives another one."
  }
  assert {
    condition     = [for c in local.verifier.azurerm_postgresql_flexible_server_configuration : upper(c.value) if c.name == "azure.extensions"] == ["PG_TRGM"]
    error_message = "azure.extensions is not PG_TRGM."
  }
  assert {
    condition     = local.verifier.azurerm_postgresql_flexible_server_database[*].name == ["northgate"]
    error_message = "The database is not northgate."
  }
}

run "container_apps" {
  assert {
    condition = length(local.verifier.azurerm_container_app_environment) == 1 && alltrue([for e in local.verifier.azurerm_container_app_environment :
      contains(e.workload_profile[*].workload_profile_type, "Consumption") && length(e.workload_profile) == 1
      && endswith(e.log_analytics_workspace_id, "/workspaces/verifier")
    ])
    error_message = "The environment does not have only the profile Consumption, or its logs do not go to Log Analytics."
  }
  assert {
    condition = length([for s in local.verifier.azurerm_subnet : s if contains(local.verifier.azurerm_container_app_environment[*].infrastructure_subnet_id, s.id)
      && try(s.delegation[0].service_delegation[0].name, "") == "Microsoft.App/environments"
      && try(tonumber(split("/", s.address_prefixes[0])[1]), 32) <= 27
    ]) == 1
    error_message = "The environment is not in a subnet of /27 or larger, delegated to Microsoft.App/environments."
  }
  assert {
    condition     = length(local.verifier.azurerm_log_analytics_workspace) == 1 && alltrue([for w in local.verifier.azurerm_log_analytics_workspace : w.retention_in_days == 30 && try(w.daily_quota_gb > 0, false)])
    error_message = "Log Analytics does not keep 30 days with a limit of GB per day."
  }
  assert {
    condition     = azurerm_container_app.api.template[0].min_replicas == 1 && azurerm_container_app.api.template[0].max_replicas == 2
    error_message = "The backend does not have 1 to 2 instances."
  }
  assert {
    condition = (length(local.verifier_api.container) == 1 && local.verifier_api.container[0].cpu == 0.5
    && local.verifier_api.container[0].memory == "1Gi" && local.verifier_api.container[0].image == var.image)
    error_message = "The backend is not one container of var.image with 0.5 CPU and 1 GiB."
  }
  assert {
    condition     = azurerm_container_app.api.ingress[0].target_port == 8080
    error_message = "The backend listens on 8080."
  }
  assert {
    condition     = length(local.verifier_api_probes) > 0 && alltrue([for p in local.verifier_api_probes : p.port == 8080 && startswith(coalesce(p.path, "/"), "/api/v1/health")])
    error_message = "Azure does not ask for the health of the backend, or not at /api/v1/health."
  }
  assert {
    # Null is the value of the provider: 0 and 3. Azure accepts a delay of 1 to 60 and at most 10 failures.
    condition = alltrue([for p in local.verifier_api_probes :
      coalesce(p.initial_delay, 0) >= 1 && coalesce(p.initial_delay, 0) <= 60
      && coalesce(p.failure_count_threshold, 3) >= 1 && coalesce(p.failure_count_threshold, 3) <= 10
    ])
    error_message = "A probe does not have initial_delay 1 to 60 and failure_count_threshold 1 to 10."
  }
  assert {
    condition     = [for p in local.verifier_api.container[0].startup_probe : coalesce(p.interval_seconds, 10) * coalesce(p.failure_count_threshold, 3)] == [240]
    error_message = "The startup probe does not wait 240 seconds in total."
  }
  assert {
    # The migrations are another step: the user of the backend cannot change a table.
    condition     = try(local.verifier_api_env.SPRING_FLYWAY_ENABLED.value, "") == "false"
    error_message = "The backend runs the migrations too."
  }
}

run "new_passwords" {
  assert {
    # The date and time. A fixed number is never equal to it.
    condition     = can(regex("^20[0-9]{12}$", tostring(local.password_version))) && tostring(local.password_version) == tostring(terraform_data.passwords.input)
    error_message = "password_version is not the date and time of terraform_data.passwords: ${local.password_version}"
  }
  assert {
    # A new secret alone does not start a new revision of the backend. A new variable does.
    condition     = try(local.verifier_api_env.SECRETS_VERSION.value, "none") == tostring(local.password_version)
    error_message = "SECRETS_VERSION of the backend is not password_version: ${try(local.verifier_api_env.SECRETS_VERSION.value, "none")}"
  }
  assert {
    condition = alltrue([for version in [
      azurerm_key_vault_secret.db_owner.value_wo_version,
      azurerm_key_vault_secret.db_app.value_wo_version,
      azurerm_postgresql_flexible_server.db.administrator_password_wo_version,
    ] : version == local.password_version])
    error_message = "A new password_version does not change the two passwords."
  }
}

# As the last step, or a plan of a later day.
run "without_replace_nothing_changes" {
  assert {
    condition     = terraform_data.passwords.id == run.new_passwords.verifier_passwords_id
    error_message = "A plan without -replace makes new passwords."
  }
  assert {
    # Compared with the first run, some seconds ago: a number that follows the clock has another value now.
    condition = alltrue([for version in [
      azurerm_key_vault_secret.db_owner.value_wo_version,
      azurerm_key_vault_secret.db_app.value_wo_version,
      azurerm_postgresql_flexible_server.db.administrator_password_wo_version,
      local.verifier_api_env.SECRETS_VERSION.value,
    ] : tostring(version) == run.database.verifier_password_version])
    error_message = "A plan without -replace writes a password again, or starts a new revision."
  }
  assert {
    condition     = concat(VERIFIER_VAULTS)[*].name == run.database.verifier_vaults
    error_message = "A plan without -replace changes the name of Key Vault."
  }
}

# The first step of extras/infra/README.md, when the environment exists. The ID and not the number: two runs can be in the same second.
run "with_replace_all_is_written_again" {
  plan_options {
    target = [
      azurerm_consumption_budget_subscription.monthly,
      azurerm_container_app_job.migrations,
    ]
    replace = [terraform_data.passwords]
  }
  assert {
    condition     = terraform_data.passwords.id != run.without_replace_nothing_changes.verifier_passwords_id
    error_message = "-replace does not make new passwords."
  }
  assert {
    condition = alltrue([for version in [
      azurerm_key_vault_secret.db_owner.value_wo_version,
      azurerm_key_vault_secret.db_app.value_wo_version,
      azurerm_postgresql_flexible_server.db.administrator_password_wo_version,
    ] : tostring(version) == tostring(terraform_data.passwords.input)])
    error_message = "The first step does not write the two passwords and the one of the database again."
  }
  assert {
    condition     = concat(VERIFIER_VAULTS)[*].name == run.database.verifier_vaults
    error_message = "New passwords change the name of Key Vault, so Terraform would create another one."
  }
}

run "the_last_step_keeps_the_new_passwords" {
  assert {
    condition     = terraform_data.passwords.id == run.with_replace_all_is_written_again.verifier_passwords_id
    error_message = "The last step makes new passwords, which the migrations do not have."
  }
  assert {
    condition     = local.verifier_api_env.SECRETS_VERSION.value == run.with_replace_all_is_written_again.verifier_password_version
    error_message = "The last step does not start a revision with the new passwords."
  }
}

run "migrations" {
  assert {
    condition     = length(azurerm_container_app_job.migrations.manual_trigger_config) == 1 && length(azurerm_container_app_job.migrations.schedule_trigger_config) == 0 && length(azurerm_container_app_job.migrations.event_trigger_config) == 0
    error_message = "A person does not start the migrations."
  }
  assert {
    condition = join(" ", concat(
      coalesce(azurerm_container_app_job.migrations.template[0].container[0].command, []),
      coalesce(azurerm_container_app_job.migrations.template[0].container[0].args, []),
    )) == "java -XX:MaxRAMPercentage=70 -Dloader.main=com.northgate.app.Migrations -cp app.jar org.springframework.boot.loader.launch.PropertiesLauncher"
    error_message = "The migrations do not have the entrypoint of compose.yaml."
  }
  assert {
    condition     = azurerm_container_app_job.migrations.template[0].container[0].image == var.image
    error_message = "The migrations do not use var.image."
  }
}
