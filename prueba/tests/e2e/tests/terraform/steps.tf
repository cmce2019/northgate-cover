# Resources that do nothing, in the place of the ones of extras/infra/container-apps. passwords.tf has the terraform_data and the
# local values of extras/infra/, copied by steps.spec.ts. A file with the name in /work/refuse makes Azure "refuse" that resource.
variable "subscription_id" {
  default = "00000000-0000-0000-0000-000000000000"
}

variable "image" {
  default = "first"
}

resource "terraform_data" "budget" {
  provisioner "local-exec" {
    command = "test ! -e /work/refuse/budget"
  }
}

resource "terraform_data" "vault" {
  input = local.suffix
}

resource "terraform_data" "database" {
  input            = { password = tostring(local.password_version), name = local.suffix }
  triggers_replace = local.password_version

  provisioner "local-exec" {
    command = "test ! -e /work/refuse/database"
  }
}

resource "terraform_data" "job" {
  input      = { password = tostring(local.password_version), image = var.image }
  depends_on = [terraform_data.database, terraform_data.vault]
}

resource "terraform_data" "api" {
  input            = { password = tostring(local.password_version), image = var.image }
  triggers_replace = [local.password_version, var.image]
  depends_on       = [terraform_data.database, terraform_data.vault]

  provisioner "local-exec" {
    command = "test ! -e /work/refuse/api"
  }
}
