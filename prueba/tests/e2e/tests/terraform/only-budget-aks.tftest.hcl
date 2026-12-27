# Must fail: with only the budget and what it needs, nobody can read the cluster.
run "the_budget_does_not_need_the_cluster" {
  plan_options {
    target = [azurerm_consumption_budget_subscription.monthly]
  }
  assert {
    condition     = azurerm_kubernetes_cluster.aks.name != ""
    error_message = "The cluster has no name."
  }
}
