# ADR-009: Backend on Azure Container Apps, page on the local machine

**Status:** replaced by AKS ([ADR-008](008-aks-terraform.md)). Its Terraform was never applied, and is not in the repository.

## Decision

- The backend runs in Container Apps, with the public image of CI.
- Azure Database for PostgreSQL, its password in Key Vault, logs in Log Analytics.
- Login with Entra ID.
- The local Nginx sends `/api` to Azure.

## Rejected

- App Service: valid, but further from Kubernetes
- AKS first: a whole cluster for one container
- Keycloak on the Mac: Azure cannot reach it
- Keycloak in Azure: one more service
- Azure Container Registry: one more thing to pay

## Consequences

Entra ID tokens live 60 to 90 minutes. `Log out` cannot end them sooner.
