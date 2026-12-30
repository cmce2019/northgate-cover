# ADR-008: Temporary AKS environment, created with Terraform

**Status:** accepted

## Decision

- A person applies the Terraform and deletes everything after use.
- One machine with 4 CPUs, the whole quota of the free trial.
- No public entry: only a tunnel with `kubectl port-forward`.
- PostgreSQL runs inside the cluster, with invented data.

## Rejected

- Bicep: only for Azure
- The Azure portal: cannot be repeated or reviewed
- GitHub Actions applies Terraform: a public repository would reach a personal subscription

## Consequences

- It costs money while it exists, and the budget only warns
- No high availability and no backup
- The state can contain secrets: it is never in Git

## Reconsider when

Real users need it: then managed PostgreSQL, Key Vault and HTTPS.
