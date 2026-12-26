# ADR-008: Temporary AKS environment, created with Terraform

**Status:** accepted

## Context

A local cluster cannot show that the same images and the same release process work in a cloud. The subscription is personal, and the repository is public.

## Decision

- Terraform in `infra/` creates everything in Azure. A person applies it from their machine. Agents write and test it without access to Azure.
- The environment is created, used to record evidence, and deleted.
- One machine with 4 CPUs, the whole quota of the free trial (changed on 2026-12-26). AKS does not support the two smaller machines that were planned first (E10).
- The application is not reachable from the internet. A person opens a tunnel with `kubectl port-forward`.
- PostgreSQL and Keycloak run inside the cluster, only with demo data.

## Rejected

| Option | Why |
|---|---|
| Bicep | Good, and without a state file, but only for Azure |
| The Azure portal | Cannot be repeated or reviewed |
| A separate repository | The client asks for one. With a team it would be separate: other permissions, other pace, more risk |
| GitHub Actions applies Terraform | Gives a public repository access to a personal subscription |
| A public address | Needs a domain, HTTPS and more protection |

## Consequences

- It costs money while it exists. The budget only warns, it does not stop the spending
- The Terraform state can contain secrets. It is in private Azure storage, never in Git
- It is not high availability: the database has one instance, and there is one machine
- No update of the cluster, because it needs a second machine for a while: it is created again

## Reconsider when

It must stay on, or real users need it: then managed PostgreSQL, Key Vault, a domain and HTTPS.
