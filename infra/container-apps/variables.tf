variable "subscription_id" {
  description = "Subscription where everything is created."
  type        = string
}

variable "image" {
  description = "Image of the backend with its digest, as CI published it: <repository>@sha256:<digest>."
  type        = string

  validation {
    condition     = can(regex("^[^[:space:]]+@sha256:[0-9a-f]{64}$", var.image))
    error_message = "image needs a digest, such as registry.example.com/api@sha256:<64 characters>: a tag can move."
  }
}

# The login of the backend: with Entra ID, of the registration of the API.
variable "login_issuer" {
  description = "Issuer of the tokens of the login. With Entra ID: https://login.microsoftonline.com/<tenant ID>/v2.0."
  type        = string

  # The backend compares the issuer letter by letter.
  validation {
    condition     = can(regex("^https://[^[:space:]]*[^/[:space:]]$", var.login_issuer))
    error_message = "login_issuer must start with https://, and must not end with / or a space."
  }
}

variable "login_audience" {
  description = "Audience of the tokens of the login. With Entra ID: the ID of the application northgate-api."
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
  description = "IPv4 ranges that can reach the backend. One address is written as a /32, such as 192.0.2.7/32."
  type        = list(string)

  validation {
    # Without any rule Azure lets everybody in.
    condition     = length(var.allowed_addresses) > 0
    error_message = "allowed_addresses needs at least one range: without any, everybody can reach the backend."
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
}

variable "location" {
  description = "Region of Azure."
  type        = string
  default     = "spaincentral"
}
