# After the runs of limits.tftest.hcl, which infra.ts puts before these.
run "address_without_a_mask" {
  command = plan
  variables {
    allowed_addresses = ["192.0.2.7"]
  }
  expect_failures = [var.allowed_addresses]
}

run "range_that_does_not_start_at_its_first_address" {
  command = plan
  variables {
    allowed_addresses = ["192.0.2.7/24"]
  }
  expect_failures = [var.allowed_addresses]
}

run "wrong_start_after_a_good_one" {
  command = plan
  variables {
    allowed_addresses = ["192.0.2.0/24", "192.0.2.9/29"]
  }
  expect_failures = [var.allowed_addresses]
}

run "smaller_range_that_starts_at_its_first_address" {
  command = plan
  variables {
    allowed_addresses = ["192.0.2.8/29"]
  }
}

# For AKS it is not an address, and has another meaning.
run "zeros_as_one_address" {
  command = plan
  variables {
    allowed_addresses = ["0.0.0.0/32"]
  }
  expect_failures = [var.allowed_addresses]
}

run "zeros_as_one_address_after_a_good_one" {
  command = plan
  variables {
    allowed_addresses = ["192.0.2.7/32", "0.0.0.0/32"]
  }
  expect_failures = [var.allowed_addresses]
}
