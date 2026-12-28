run "machine_when_nobody_gives_one" {
  assert {
    condition     = azurerm_kubernetes_cluster.aks.default_node_pool[0].vm_size == "Standard_D4s_v5" && azurerm_kubernetes_cluster.aks.default_node_pool[0].node_count == 1
    error_message = "The cluster is not one Standard_D4s_v5."
  }
}

run "the_other_machine" {
  command = plan
  variables {
    machine_type = "Standard_D4as_v5"
  }
  assert {
    condition     = azurerm_kubernetes_cluster.aks.default_node_pool[0].vm_size == "Standard_D4as_v5" && azurerm_kubernetes_cluster.aks.default_node_pool[0].node_count == 1
    error_message = "The cluster is not one Standard_D4as_v5."
  }
}

run "machine_that_aks_does_not_support" {
  command = plan
  variables {
    machine_type = "Standard_B2s_v2"
  }
  expect_failures = [var.machine_type]
}

run "machine_with_2_cpus" {
  command = plan
  variables {
    machine_type = "Standard_D2s_v5"
  }
  expect_failures = [var.machine_type]
}

run "machine_with_8_cpus" {
  command = plan
  variables {
    machine_type = "Standard_D8s_v5"
  }
  expect_failures = [var.machine_type]
}

# 4 CPUs too, but not one of the two that the README looks for in the region (E10_AC4).
run "machine_of_another_generation" {
  command = plan
  variables {
    machine_type = "Standard_D4s_v6"
  }
  expect_failures = [var.machine_type]
}
