# Must fail: the first step does not create the backend, so nobody can read it.
run "first_step_has_no_backend" {
  plan_options {
    target = [
      azurerm_consumption_budget_subscription.monthly,
      azurerm_container_app_job.migrations,
    ]
  }
  assert {
    condition     = azurerm_container_app.api.name != ""
    error_message = "The backend has no name."
  }
}
