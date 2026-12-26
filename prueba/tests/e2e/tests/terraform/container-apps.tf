# Added to the copy of container-apps, so that the runs read short names. infra.ts writes local.verifier.
locals {
  verifier_api        = azurerm_container_app.api.template[0]
  verifier_api_env    = { for e in local.verifier_api.container[0].env : e.name => e }
  verifier_api_probes = concat(local.verifier_api.container[0].startup_probe, local.verifier_api.container[0].liveness_probe, local.verifier_api.container[0].readiness_probe)
  verifier_job_env    = { for e in azurerm_container_app_job.migrations.template[0].container[0].env : e.name => e }

  # As application.yaml makes it when nobody gives the whole address.
  verifier_api_url = try(
    local.verifier_api_env.SPRING_DATASOURCE_URL.value,
    "jdbc:postgresql://${local.verifier_api_env.DB_HOST.value}:${try(local.verifier_api_env.DB_PORT.value, "5432")}/${try(local.verifier_api_env.DB_NAME.value, "northgate")}",
    "none",
  )

  # The end of an ID of a secret without a version, by the simulated ID or built from the name.
  verifier_secrets = merge(
    { "verifier-app" = "app", "verifier-owner" = "owner" },
    { (azurerm_key_vault_secret.db_app.name) = "app", (azurerm_key_vault_secret.db_owner.name) = "owner" },
  )

  verifier_api_secrets = { for s in nonsensitive(azurerm_container_app.api.secret) : s.name =>
    try(local.verifier_secrets[regex("^https://verifier.vault.azure.net/secrets/([^/]+)", s.key_vault_secret_id)[0]], "not from Key Vault")
    if s.identity == azurerm_user_assigned_identity.api.id
  }
  verifier_job_secrets = { for s in nonsensitive(azurerm_container_app_job.migrations.secret) : s.name =>
    try(local.verifier_secrets[regex("^https://verifier.vault.azure.net/secrets/([^/]+)", s.key_vault_secret_id)[0]], "not from Key Vault")
    if s.identity == azurerm_user_assigned_identity.migrations.id
  }
  # Every variable with a secret or with PASSWORD in its name, and whose password it is.
  verifier_api_passwords = { for name, e in local.verifier_api_env : name =>
    try(local.verifier_api_secrets[e.secret_name], "not a secret") if e.secret_name != null || strcontains(name, "PASSWORD")
  }
  verifier_job_passwords = { for name, e in local.verifier_job_env : name =>
    try(local.verifier_job_secrets[e.secret_name], "not a secret") if e.secret_name != null || strcontains(name, "PASSWORD")
  }

  verifier_roles = [for r in local.verifier.azurerm_role_assignment : {
    principal = r.principal_id
    text      = "${coalesce(r.role_definition_name, "another role")} on ${try(local.verifier_secrets[regex("/vaults/verifier/secrets/([^/]+)$", r.scope)[0]], r.scope)}"
  }]
  verifier_api_roles = sort([for r in local.verifier_roles : r.text if r.principal == azurerm_user_assigned_identity.api.principal_id])
  verifier_job_roles = sort([for r in local.verifier_roles : r.text if r.principal == azurerm_user_assigned_identity.migrations.principal_id])
}
