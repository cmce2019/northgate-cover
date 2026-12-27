# ADR-009: Backend on Azure Container Apps, page on the local machine

**Status:** accepted. It comes before AKS (ADR-008).

## Context

The backend must be shown running in Azure. The page stays local for now. The subscription is personal and the data is invented.

## Decision

| Need | Azure service |
|---|---|
| Run the image of the backend | Container Apps |
| Keep that image | None: the public one that CI published in `ghcr.io`, read without a login |
| Database | Azure Database for PostgreSQL, in a private network |
| Database password | Key Vault, read with the managed identity of the backend |
| Login | Microsoft Entra ID, with the same OAuth 2.0 flow as Keycloak |
| Logs | Log Analytics, reading the JSON of S14 and S15 |

The local Nginx sends `/api` to Azure, so the browser sees one origin and CORS is not needed. Only allowed addresses can reach the backend.

Changed twice on 2026-12-27 (E13). First to a registry in Azure, because CI published nothing while the repository was private. Then back to the image of CI: another session of the person who delivers reported that the registry of GitHub stays. The repository is public since that day. So nothing runs in Azure before CI has published the image and it can be read without a login. Both are true since the same day, for the first image. The one that Azure needs has to have E13.

## Rejected

| Option | Why |
|---|---|
| App Service | Also valid. Container Apps is closer to the step to Kubernetes |
| AKS first | A whole cluster to operate for one container |
| Keycloak on the Mac | The backend in Azure cannot reach it to check the tokens |
| A token of a person, to read a private package of GitHub | A secret with a long life in Azure |
| Azure Container Registry | One more thing to pay, fill and delete, with an image that CI did not test. It would only avoid the wait for public images |
| Keycloak in Azure | One more service and database to operate, when Azure already has an identity service |

## Consequences

- No code of the backend is only for Azure: the differences are configuration. The page has two rules for a login server at another address: which addresses it accepts, and how it logs out
- The tokens of Entra ID live 60 to 90 minutes, and `Log out` cannot end them sooner
- Each request crosses the internet, so it is slower than locally
- It costs money while it exists. It is deleted after recording the evidence

## Reconsider when

The page must be public.
