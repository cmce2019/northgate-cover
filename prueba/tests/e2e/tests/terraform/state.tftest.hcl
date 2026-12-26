run "only_entra_id_reads_the_state" {
  assert {
    condition     = length(local.verifier.azurerm_resource_group) == 1 && length(local.verifier.azurerm_storage_account) == 1 && length(local.verifier.azurerm_storage_container) >= 1
    error_message = "The state does not have a resource group, a storage account and a container."
  }
  assert {
    # Null is the value of the provider, true for both.
    condition     = alltrue([for a in local.verifier.azurerm_storage_account : a.allow_nested_items_to_be_public == false && a.shared_access_key_enabled == false])
    error_message = "The storage of the state has anonymous access or a shared key."
  }
  assert {
    condition     = alltrue([for c in local.verifier.azurerm_storage_container : coalesce(c.container_access_type, "private") == "private"])
    error_message = "A container of the state is not private."
  }
  assert {
    condition     = alltrue([for a in local.verifier.azurerm_storage_account : try(a.blob_properties[0].versioning_enabled, false) == true])
    error_message = "The storage does not keep the versions of the state."
  }
}
