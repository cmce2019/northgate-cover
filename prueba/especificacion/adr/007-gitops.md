# ADR-007: GitHub Actions publishes, Argo CD deploys

**Status:** accepted. ADR-006 is reserved for secrets (E06).

## Context

There is a development and a production-like environment, both on one Mac. GitHub cannot reach that Mac, and the repository is public.

## Decision

| | Development | Production-like |
|---|---|---|
| Runs on | Docker Compose, `./run.sh` | `kind` cluster `northgate-prod` |
| Images | Built from the working copy | The ones CI tested, by digest. Never built again |
| Data and passwords | Its own, disposable | Its own, kept between releases |
| Changed by | The developer | Only Argo CD, from `deploy/overlays/prod` in `main` |

GitHub Actions never connects to the cluster. A person approves a release by merging the pull request that changes the digests. To roll back,
revert that pull request.

## Rejected

| Option | Why |
|---|---|
| A deploy command | Simple, but nobody notices a manual change in the cluster |
| A GitHub runner on the Mac | The repository is public: a wrong workflow could run code of a stranger on it |
| Development also in the cluster | Slower to change, and two copies of everything do not fit well in 8 GB |

## Consequences

- Git shows what runs in production, who approved it and when
- One more system to run and explain
- A rollback does not undo a migration, so each migration must work with the previous version
- It shows the release process, not high availability: everything is on one machine

## Reconsider when

GitHub can reach the cluster, or there are more environments.
