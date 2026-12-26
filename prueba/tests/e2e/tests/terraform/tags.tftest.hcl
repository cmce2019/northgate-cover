run "every_resource_has_the_tag" {
  assert {
    condition     = length(local.verifier_without_tag) == 0
    error_message = "Without project=northgate: ${join(", ", local.verifier_without_tag)}"
  }
}
