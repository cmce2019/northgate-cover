variable "subscription_id" {
  description = "Subscription where everything is created."
  type        = string
}

variable "monthly_budget" {
  description = "Cost of one month, in the currency of the subscription, that the budget warns about."
  type        = number

  validation {
    condition     = var.monthly_budget >= 1
    error_message = "monthly_budget must be at least 1: Azure accepts no smaller budget."
  }
}

variable "budget_email" {
  description = "Email that the budget warns."
  type        = string

  validation {
    condition     = can(regex("^[^@[:space:]]+@[^@[:space:]]+$", var.budget_email))
    error_message = "budget_email must be an email, with @."
  }
}

variable "allowed_addresses" {
  description = "IPv4 ranges that can reach the API of the cluster. One address is written as a /32, such as 192.0.2.7/32."
  type        = list(string)

  validation {
    # Without any range AKS lets everybody in.
    condition     = length(var.allowed_addresses) > 0
    error_message = "allowed_addresses needs at least one range: without any, everybody can reach the API of the cluster."
  }

  validation {
    # cidrnetmask refuses a number over 255, and IPv6.
    condition = alltrue([for address in var.allowed_addresses :
      can(regex("^[0-9.]+/[0-9]+$", address)) && can(cidrnetmask(address))
    ])
    error_message = "allowed_addresses takes IPv4 ranges with a mask: one address is written as a /32, such as 192.0.2.7/32."
  }

  validation {
    condition     = alltrue([for address in var.allowed_addresses : try(tonumber(split("/", address)[1]) >= 24, false)])
    error_message = "allowed_addresses takes ranges of at most 256 addresses: /24 is the largest."
  }

  validation {
    # cidrhost(range, 0) is the first address of the range.
    condition     = alltrue([for address in var.allowed_addresses : try(cidrhost(address, 0) == split("/", address)[0], false)])
    error_message = "allowed_addresses takes a range from its first address: 192.0.2.0/24, not 192.0.2.7/24."
  }

  validation {
    condition     = !contains(var.allowed_addresses, "0.0.0.0/32")
    error_message = "allowed_addresses cannot have 0.0.0.0/32: AKS reads it as another rule, not as an address."
  }
}

variable "location" {
  description = "Region of Azure."
  type        = string
  default     = "spaincentral"
}

variable "machine_type" {
  description = "Size of the one machine of the cluster. It has 4 CPUs, the whole quota of a free trial."
  type        = string
  default     = "Standard_D4s_v5"

  validation {
    condition     = contains(["Standard_D4s_v5", "Standard_D4as_v5"], var.machine_type)
    error_message = "machine_type is Standard_D4s_v5 or Standard_D4as_v5: AKS needs 4 CPUs there, and a free trial has no more."
  }
}

variable "kubernetes_version" {
  description = "Version of Kubernetes."
  type        = string
  default     = "1.37"
}

variable "logs" {
  description = "Sends the logs of the API to Azure (LOGS.md). Turn it on only for a cluster that already works: not when it is created."
  type        = bool
  default     = false
}
