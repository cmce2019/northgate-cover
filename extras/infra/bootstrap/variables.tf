variable "subscription_id" {
  description = "Subscription where everything is created."
  type        = string
}

variable "location" {
  description = "Region of Azure."
  type        = string
  default     = "spaincentral"
}
