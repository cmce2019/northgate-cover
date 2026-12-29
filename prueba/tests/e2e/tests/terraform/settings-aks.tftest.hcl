# The table of settings of the story. Where null is accepted, it is the same value in the provider.
run "names" {
  assert {
    # The names in the commands of extras/infra/aks/README.md.
    condition     = azurerm_resource_group.aks.name == "northgate-aks" && azurerm_kubernetes_cluster.aks.name == "northgate" && azurerm_kubernetes_cluster.aks.resource_group_name == "northgate-aks" && azurerm_kubernetes_cluster.aks.node_resource_group == "northgate-aks-nodes"
    error_message = "The cluster is not northgate in northgate-aks, with its machine in northgate-aks-nodes."
  }
  assert {
    condition     = azurerm_resource_group.aks.location == "spaincentral" && azurerm_kubernetes_cluster.aks.location == "spaincentral"
    error_message = "The location is not spaincentral when nobody gives another one."
  }
  assert {
    condition     = azurerm_kubernetes_cluster.aks.kubernetes_version == "1.37"
    error_message = "The version is not 1.37 when nobody gives another one."
  }
  assert {
    condition     = coalesce(azurerm_kubernetes_cluster.aks.sku_tier, "Free") == "Free"
    error_message = "The control plane is not the free one."
  }
}

run "who_can_enter" {
  assert {
    condition     = azurerm_kubernetes_cluster.aks.local_account_disabled == true
    error_message = "The cluster has local accounts."
  }
  assert {
    condition     = try(azurerm_kubernetes_cluster.aks.azure_active_directory_role_based_access_control[0].azure_rbac_enabled, null) == true && coalesce(azurerm_kubernetes_cluster.aks.role_based_access_control_enabled, true)
    error_message = "The roles of Azure do not decide who can do what."
  }
  assert {
    condition     = azurerm_kubernetes_cluster.aks.azure_active_directory_role_based_access_control[0].tenant_id == "00000000-0000-0000-0000-00000000000c"
    error_message = "tenant_id is not the one of azurerm_client_config."
  }
  assert {
    condition     = try(sort(azurerm_kubernetes_cluster.aks.api_server_access_profile[0].authorized_ip_ranges), []) == tolist(["192.0.2.0/24", "192.0.2.7/32"])
    error_message = "The API does not accept exactly the allowed addresses."
  }
  assert {
    condition     = azurerm_kubernetes_cluster.aks.run_command_enabled == false
    error_message = "Azure can run commands in the cluster from outside the allowed addresses."
  }
  assert {
    # Then a second person who applies would change something.
    condition     = !can(regex("00000000-0000-0000-0000-00000000000[de]", jsonencode(local.verifier_addresses)))
    error_message = "A resource depends on who applies."
  }
}

run "network" {
  assert {
    condition     = azurerm_kubernetes_cluster.aks.network_profile[0].network_plugin == "azure" && azurerm_kubernetes_cluster.aks.network_profile[0].network_plugin_mode == "overlay"
    error_message = "The network is not azure with overlay."
  }
  assert {
    condition     = azurerm_kubernetes_cluster.aks.network_profile[0].network_policy == "cilium" && azurerm_kubernetes_cluster.aks.network_profile[0].network_data_plane == "cilium"
    error_message = "Cilium does not enforce the network policies."
  }
  assert {
    condition     = coalesce(azurerm_kubernetes_cluster.aks.network_profile[0].load_balancer_sku, "standard") == "standard" && coalesce(azurerm_kubernetes_cluster.aks.network_profile[0].outbound_type, "loadBalancer") == "loadBalancer"
    error_message = "The outgoing traffic does not use a standard load balancer."
  }
}

run "one_machine_and_nothing_adds_another" {
  assert {
    condition     = azurerm_kubernetes_cluster.aks.default_node_pool[0].node_count == 1
    error_message = "The cluster does not have one machine."
  }
  assert {
    condition     = !coalesce(azurerm_kubernetes_cluster.aks.default_node_pool[0].auto_scaling_enabled, false)
    error_message = "Kubernetes can add machines."
  }
  assert {
    condition     = azurerm_kubernetes_cluster.aks.node_provisioning_profile[0].mode == "Manual" && azurerm_kubernetes_cluster.aks.node_provisioning_profile[0].default_node_pools == "None"
    error_message = "Azure can create machines by itself."
  }
  assert {
    condition     = azurerm_kubernetes_cluster.aks.automatic_upgrade_channel == null && azurerm_kubernetes_cluster.aks.node_os_upgrade_channel == "None"
    error_message = "An update by itself needs one more machine."
  }
  assert {
    condition     = !coalesce(azurerm_kubernetes_cluster.aks.default_node_pool[0].node_public_ip_enabled, false) && azurerm_kubernetes_cluster.aks.default_node_pool[0].node_public_ip_prefix_id == null
    error_message = "The machine has a public address."
  }
  assert {
    condition     = azurerm_kubernetes_cluster.aks.default_node_pool[0].os_disk_size_gb == 64 && azurerm_kubernetes_cluster.aks.default_node_pool[0].max_pods == 60
    error_message = "The machine does not have a disk of 64 GB and 60 pods."
  }
}

run "another_region_version_and_address" {
  command = plan
  variables {
    location           = "westeurope"
    kubernetes_version = "1.36"
    allowed_addresses  = ["192.0.2.9/32"]
  }
  assert {
    condition     = azurerm_resource_group.aks.location == "westeurope" && azurerm_kubernetes_cluster.aks.location == "westeurope"
    error_message = "location does not decide the region."
  }
  assert {
    condition     = azurerm_kubernetes_cluster.aks.kubernetes_version == "1.36"
    error_message = "kubernetes_version does not decide the version."
  }
  assert {
    condition     = try(tolist(azurerm_kubernetes_cluster.aks.api_server_access_profile[0].authorized_ip_ranges), []) == tolist(["192.0.2.9/32"])
    error_message = "allowed_addresses does not decide who reaches the API."
  }
}
