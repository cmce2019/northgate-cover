# The first step of extras/infra/README.md, with its two -target, and then the last one. infra.ts puts the addresses in the
# place of the words in capitals. A resource that a step does not create cannot be read here: that is an error.
run "first_step_creates_all_that_the_migrations_need" {
  plan_options {
    target = [
      azurerm_consumption_budget_subscription.monthly,
      azurerm_container_app_job.migrations,
    ]
  }
  assert {
    condition     = azurerm_consumption_budget_subscription.monthly.amount == 25
    error_message = "The first step does not create the budget."
  }
  assert {
    # The names in the commands of the README.
    condition     = azurerm_container_app_job.migrations.name == "northgate-migrations" && azurerm_container_app_job.migrations.resource_group_name == "northgate-container-apps"
    error_message = "The job is not northgate-migrations in northgate-container-apps."
  }
  assert {
    # The migrations create pg_trgm, which Azure refuses without this.
    condition     = [for c in concat(VERIFIER_CONFIGURATIONS) : upper(c.value) if c.name == "azure.extensions"] == ["PG_TRGM"]
    error_message = "The first step does not allow the extension pg_trgm."
  }
  assert {
    condition     = concat(VERIFIER_DATABASES)[*].name == ["northgate"]
    error_message = "The first step does not create the database northgate."
  }
  assert {
    condition     = length([for r in concat(VERIFIER_ROLES) : r if r.principal_id == azurerm_user_assigned_identity.migrations.principal_id]) == 2
    error_message = "The first step does not let the migrations read their two passwords."
  }
  assert {
    # A permission can take 10 minutes, and the last step needs it.
    condition     = length([for r in concat(VERIFIER_ROLES) : r if r.principal_id == azurerm_user_assigned_identity.api.principal_id]) == 1
    error_message = "The first step does not let the backend read its password."
  }
}

run "last_step_creates_the_backend" {
  assert {
    condition     = azurerm_container_app.api.name != ""
    error_message = "The last step does not create the backend."
  }
}
