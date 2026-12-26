# Added to container-apps.tf for the runs of design.tftest.hcl, which compare one run with the next one.
output "verifier_password_version" {
  value = tostring(local.password_version)
}

output "verifier_passwords_id" {
  value = terraform_data.passwords.id
}

output "verifier_vaults" {
  value = concat(VERIFIER_VAULTS)[*].name
}

# Each run without a target ends in another second, so that a value that follows the clock is another one in the next run.
resource "terraform_data" "verifier_next_second" {
  triggers_replace = timestamp()

  provisioner "local-exec" {
    command = "now=$(date +%s); while [ \"$(date +%s)\" = \"$now\" ]; do sleep 0.1; done"
  }
}
