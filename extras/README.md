# Extra: how the application scales, and its environments

> **Extra, not part of the assessment.** Its purpose is to confirm that the application scales, and that the same code can be delivered to a real cloud. The exercise is in [`prueba/`](../prueba/src/README.md) and needs only Docker: `./run.sh`.

| Question | Short answer |
|---|---|
| Does it scale? | Yes, by adding instances, without a change in the code: [measured](#does-it-scale) |
| Where does it run? | On your machine with Docker, and in production on Azure (AKS): [environments](#the-environments) |
| How does a change get there? | A push to this branch: GitHub Actions tests and publishes, Argo CD delivers: [the way of a change](#the-way-of-a-change) |
| Can I create it again? | Yes, from this branch: [start it](#start-it) |

## Does it scale?

Any instance can answer any request. It keeps nothing that another one needs: the login is in the token of each request, and the keys, revisions and locks are in PostgreSQL.

| Instances | Reads a second | 95% are faster than |
|---:|---:|---|
| 1 | 38 | 2.7 to 3.0 s |
| 2 | 65 | 1.5 to 1.6 s |
| 4 | 93 | 1.1 to 1.3 s |

- **Conditions:** Docker on one computer, 50 users without pauses for 15 seconds, 100,000 policies, 0.3 processors for each instance and 1.5 for PostgreSQL. Every answer was a `200`. The seconds are long because the instances were small on purpose: the test compares, it does not promise a time.
- **The data stays right.** 30 users created quotes and issued policies at the same time: no quote was issued twice, and no version or movement was missing.
- **The limit is the database.** There is one, so four instances are not four times as fast.
- **Instances need time after a start.** Just after three of the four had started again, there were 36 reads a second and some `503`. When 50 users then changed one single policy, they got only `409` or `503`: no change was saved, and none by half. With 0.3 processors, a start is slow.

**To add instances:** change `replicas` of the API in [`api.yaml`](deploy/base/api.yaml), now 2, and deliver it like any other change. More instances were measured on Docker, not on Kubernetes.

## The environments

```mermaid
flowchart LR
  D[Developer] -->|push| X[Branch extras]
  X --> CI[GitHub Actions<br/>tests, images]
  CI -->|version| DP[Branch deployed/prod]
  DP -->|Argo CD| PAGE[Angular page<br/>your machine]
  DP -->|Argo CD| API[API and PostgreSQL<br/>AKS]
  PAGE -->|/api, through a tunnel| API
```

| Environment | Version | Runs on | Login | Address |
|---|---|---|---|---|
| Local copy | Your files | Docker | Keycloak | `http://localhost:8080` |
| **Production** | `deployed/prod` | API and PostgreSQL on AKS. The Angular page and Argo CD on your machine | Entra ID | `http://localhost:28380` |
| Production without Azure, for when AKS is deleted | `deployed/prod` | Local Kubernetes | Keycloak | `http://localhost:28280` |

- **Same code everywhere.** Only settings change: [`overlays/`](deploy/overlays/) for Kubernetes, and three settings of the API for another login provider.
- **Each environment has its own data, passwords and images.** Nothing is copied from one to another.
- **No development environment:** the local copy does that work, and the free trial of Azure has 4 processors, enough for one small cluster.
- **AKS has no public address.** The page reaches the API through a tunnel, because the application has only invented data and no HTTPS.
- **Passwords are never in Git.** They are random and made when an environment is created ([ADR-006](adr/006-secrets.md)).
- **Azure is written in Terraform:** the cluster, a budget that warns, and the logs ([ADR-008](adr/008-aks-terraform.md)).

## The way of a change

1. A push to this branch, `extras`, runs all checks. Only do it with a version that worked in the local copy: the push is the approval.
2. If they pass, CI publishes the images and writes the version in the branch `deployed/prod`.
3. Argo CD sees it, and brings the API to AKS and the page to your machine.

- **A check fails:** nothing is written, and production stays as it is.
- **Without a stop:** the migrations run first, and one API instance is always ready.
- **To go back:** put an earlier version in `deployed/prod` ([Roll back](deploy/README.md#roll-back)). The data stays.
- **GitHub never connects to a cluster:** Argo CD fetches the version ([ADR-007](adr/007-gitops.md)).
- **`main` delivers nothing.** It has only the exercise. The first four releases came from an earlier branch, `release`.

## Start it

Run every command from the root folder of the repository, on this branch.

| Environment | Create | Delete, also its data |
|---|---|---|
| Local copy | `./run.sh` | `./run.sh reset` |
| Production without Azure | `extras/deploy/environment.sh create prod` | `extras/deploy/environment.sh delete prod` |
| Production on AKS | [Step by step](deploy/aks/README.md#step-by-step): Entra ID, Terraform, then `extras/deploy/aks/aks.sh create` | [Delete everything](infra/aks/README.md#delete) |

**AKS costs 6 to 8 USD a day until you delete it.** `extras/deploy/aks/aks.sh delete` deletes only the local half.

## What was seen

| | Seen | Not seen |
|---|---|---|
| Delivery | Four releases reached the local production | A rollback of production on GitHub |
| A trial on AKS, 2026-12-28 | A quote, a policy, a new version that arrived by itself, a rollback | |
| Production on AKS, 2026-12-29 | It started with the third release, and its page and API answered. The fourth arrived by itself, less than 2 minutes after CI wrote it | A login, a quote or a policy, a rollback |

**Not built:** more than one machine or database, automatic scaling, backups, HTTPS and a public address.

## Guides

| Folder | Guides |
|---|---|
| `extras/deploy/` | [Run on Kubernetes](deploy/README.md), [production on AKS](deploy/aks/README.md) |
| `extras/infra/` | [Terraform for Azure](infra/README.md), [AKS](infra/aks/README.md), [its logs](infra/aks/LOGS.md), [the page with Entra ID](infra/page/README.md) |
| `extras/adr/` | Decisions: [passwords](adr/006-secrets.md), [delivery](adr/007-gitops.md), [AKS](adr/008-aks-terraform.md), [Container Apps](adr/009-container-apps.md) |
