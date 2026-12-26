run "the_verifier_waits_for_this_failure" {
  command = plan
  assert {
    condition     = length(local.verifier_addresses) < 0
    error_message = "This assertion is always wrong."
  }
}
