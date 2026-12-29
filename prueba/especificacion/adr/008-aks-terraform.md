# ADR-008: Temporary AKS environment, created with Terraform

**Status:** accepted

## Context

A local cluster cannot show that the same images and the same release process work in a cloud. The subscription is personal, and the repository is public.

## Decision

- Terraform in `infra/` creates everything in Azure. A person applies it from their machine. Agents write and test it without access to Azure.
- The environment is created, used to record evidence, and deleted.
- Only Terraform and `infra/aks/README.md`, without a script (changed on 2026-12-26). It shares the storage of the state with the environment of ADR-009, and that storage is deleted only when both are gone (E10).
- One machine with 4 CPUs, the whole quota of the free trial (changed on 2026-12-26). AKS does not support the two smaller machines that were planned first (E10).
- The application is not reachable from the internet. A person opens a tunnel with `kubectl port-forward`.
- PostgreSQL and Keycloak run inside the cluster, only with demo data.
- Names inside the cluster: the default of AKS stays (LocalDNS, on from Kubernetes 1.37.2), and a network rule that only AKS has opens it (added on 2026-12-26, E11).
- The logs of the API can go to Log Analytics, with a switch that is off by default, so the creation of the cluster never depends on them (S62).

## Rejected

| Option | Why |
|---|---|
| Bicep | Good, and without a state file, but only for Azure |
| The Azure portal | Cannot be repeated or reviewed |
| A separate repository | The client asks for one. With a team it would be separate: other permissions, other pace, more risk |
| GitHub Actions applies Terraform | Gives a public repository access to a personal subscription |
| A script with `check`, `create`, `stop`, `start` and `delete` | Planned first. The application on AKS is most likely not delivered, so the cluster is created once at most. Nobody could try the script against Azure, and every command brings its own errors |
| LocalDNS switched off | `azurerm` 5.16.0 has no argument for it. A command after each creation would install the only machine again (E11) |
| A public address | Needs a domain, HTTPS and more protection |

## Consequences

- Created and deleted twice, in other sessions of the person who delivers: on 2026-12-26 in 5 min 23 s and 5 min 59 s, and on 2026-12-28 in 6 and 5 minutes, to try an access token (E34). Created once more on 2026-12-28 in 4 min 54 s, for the application. The real cost is not known yet
- It costs money while it exists. The budget only warns, it does not stop the spending
- The Terraform state can contain secrets. It is in private Azure storage, never in Git
- It is not high availability: the database has one instance, and there is one machine
- No pause to save money at night: it is deleted and created again
- A person looks at the region, the machine and the CPUs before creating, and at what is left after deleting. No program does it
- No update of the cluster, because it needs a second machine for a while: it is created again

## Reconsider when

It must stay on, or real users need it: then managed PostgreSQL, Key Vault, a domain and HTTPS. A script, if E11 is built and somebody uses the cluster for days.
