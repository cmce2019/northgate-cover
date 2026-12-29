output "api_url" {
  description = "Address of the backend, for the allowed addresses."
  value       = "https://${azurerm_container_app.api.ingress[0].fqdn}"
}

output "resource_group_name" {
  value = azurerm_resource_group.main.name
}

output "migrations_job_name" {
  value = azurerm_container_app_job.migrations.name
}
