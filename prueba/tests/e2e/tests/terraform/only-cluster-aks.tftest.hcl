# Must fail: with only the cluster and what it needs, nobody can read the budget.
run "the_cluster_does_not_need_the_budget" {
  plan_options {
    target = [azurerm_kubernetes_cluster.aks]
  }
  assert {
    condition     = azurerm_consumption_budget_subscription.monthly.name != ""
    error_message = "The budget has no name."
  }
}
