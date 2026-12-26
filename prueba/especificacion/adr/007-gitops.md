# ADR-007: GitHub Actions publishes, Argo CD deploys

**Status:** accepted, changed on 2026-12-26: a development environment in a cluster, and production only from the branch `release`. Passwords: [ADR-006](006-secrets.md).

## Context

There is a local copy for the developer, a development and a production-like environment, all on one Mac. GitHub cannot reach that Mac, and the repository is public.

## Decision

| | Local copy | Development | Production-like |
|---|---|---|---|
| Runs on | Docker Compose, `./run.sh` | `kind` cluster `northgate-dev` | `kind` cluster `northgate-prod` |
| Images | Built from the working copy | The ones CI tested, by digest | The same digests that ran in development. Never built again |
| Data and passwords | Its own, disposable | Its own, disposable | Its own, kept between releases |
| Follows | The developer | Argo CD, `deploy/overlays/dev` of `main` | Argo CD, `deploy/overlays/prod` of `release` |
| A new version arrives | At once | After every merge to `main`, without a person | When a person merges a pull request into `release` |

`release` is one branch that stays. It only receives commits of `main`, so a correction also goes to `main` first. Each release gets a Git tag.

The workflow proposes a release as one commit on top of `release`: the complete files of a tested commit of `main`, with the three digests (E09). It is not a normal merge, because after a rollback Git would leave out the changes that were taken back, without a message.

GitHub Actions never connects to the cluster. A person approves a release by merging the pull request from `main` into `release`, which has the digests. To roll back,
revert that pull request.

## Rejected

| Option | Why |
|---|---|
| A deploy command | Simple, but nobody notices a manual change in the cluster |
| A GitHub runner on the Mac | The repository is public: a wrong workflow could run code of a stranger on it |
| Production from `main`, as decided first | Everything that is merged is one click from production, and Git does not show what was released apart from what is only finished |
| One branch for each release, `release/1.0` | Useful to support several versions at once. Here only one runs |
| Argo CD Image Updater | One more program, and it needs the right to write in Git. The workflow already knows the digests |
| A stored token for the workflow that proposes a release | It does not end, and could change the workflows. The token of the run is enough, except when GitHub refuses a change of a workflow. Then a person runs two commands |
| Both environments in one cluster, in two namespaces | Less memory, but a mistake in the cluster or in Argo CD reaches both |

## Consequences

- Git shows what runs in production, who approved it and when
- One more system to run and explain
- A rollback does not undo a migration, so each migration must work with the previous version, and the migrations of the previous version must accept a database that has more of them (E09)
- Two clusters need more memory. E22 measures it, and either one can be stopped
- It shows the release process, not high availability: everything is on one machine

## Reconsider when

GitHub can reach the cluster, or two versions must be supported at once.
