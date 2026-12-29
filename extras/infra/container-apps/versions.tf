terraform {
  required_version = "1.17.3"

  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = "5.16.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "3.9.1"
    }
  }

  # Its settings name the storage of a person, so init gets them: see ../README.md.
  backend "azurerm" {}
}
