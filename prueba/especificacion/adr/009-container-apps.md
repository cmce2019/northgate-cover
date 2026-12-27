# ADR-009: Backend on Azure Container Apps, page on the local machine

**Status:** accepted. It comes before AKS (ADR-008).

## Context

The backend must be shown running in Azure. The page stays local for now. The subscription is personal and the data is invented.

## Decision

| Need | Azure service |
|---|---|
| Run the image of the backend | Container Apps |
| Keep that image, private | Container Registry, Basic. A person pushes, the backend reads with its identity |
| Database | Azure Database for PostgreSQL, in a private network |
| Database password | Key Vault, read with the managed identity of the backend |
| Login | Microsoft Entra ID, with the same OAuth 2.0 flow as Keycloak |
| Logs | Log Analytics, reading the JSON of S14 and S15 |

The local Nginx sends `/api` to Azure, so the browser sees one origin and CORS is not needed. Only allowed addresses can reach the backend.

Changed on 2026-12-27 (E13): the image was the one that CI published. CI publishes nothing while the repository is private, so a person builds it from the same commit and pushes it to a registry in Azure. When it is public, `image` can name the one of CI, and the registry is not needed.

## Rejected

| Option | Why |
|---|---|
| App Service | Also valid. Container Apps is closer to the step to Kubernetes |
| AKS first | A whole cluster to operate for one container |
| Keycloak on the Mac | The backend in Azure cannot reach it to check the tokens |
| A token of a person, to read a private package of GitHub | A secret with a long life in Azure |
| Keycloak in Azure | One more service and database to operate, when Azure already has an identity service |

## Consequences

- No code of the backend is only for Azure: the differences are configuration. The page has two rules for a login server at another address: which addresses it accepts, and how it logs out
- The tokens of Entra ID live 60 to 90 minutes, and `Log out` cannot end them sooner
- Each request crosses the internet, so it is slower than locally
- It costs money while it exists. It is deleted after recording the evidence

## Reconsider when

The page must be public.
