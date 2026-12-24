# ADR-009: Backend on Azure Container Apps, page on the local machine

**Status:** accepted. It comes before AKS (ADR-008).

## Context

The backend must be shown running in Azure. The page stays local for now. The subscription is personal and the data is invented.

## Decision

| Need | Azure service |
|---|---|
| Run the image that CI published | Container Apps |
| Database | Azure Database for PostgreSQL, in a private network |
| Database password | Key Vault, read with the managed identity of the backend |
| Login | Microsoft Entra ID, with the same OAuth 2.0 flow as Keycloak |
| Logs | Log Analytics, reading the JSON of S14 and S15 |

The local Nginx sends `/api` to Azure, so the browser sees one origin and CORS is not needed. Only allowed addresses can reach the backend.

## Rejected

| Option | Why |
|---|---|
| App Service | Also valid. Container Apps is closer to the step to Kubernetes |
| AKS first | A whole cluster to operate for one container |
| Keycloak on the Mac | The backend in Azure cannot reach it to check the tokens |
| Keycloak in Azure | One more service and database to operate, when Azure already has an identity service |

## Consequences

- No product code is only for Azure: the differences are configuration
- Each request crosses the internet, so it is slower than locally
- It costs money while it exists. It is deleted after recording the evidence

## Reconsider when

The page must be public.
