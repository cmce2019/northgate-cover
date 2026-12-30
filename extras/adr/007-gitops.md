# ADR-007: GitHub Actions publishes, Argo CD deploys

**Status:** accepted

## Decision

- A push to `extras` is the approval: CI publishes its tested images and writes their digests in `deployed/prod`. Argo CD follows that branch.
- GitHub never connects to a cluster. Production's API can run on AKS.

## Rejected

- A branch `release` and an environment for development: built first and used for four releases, then removed. With one person, `release` was only a copy of `main`
- Argo CD follows `extras`: it does not wait for checks
- A runner on the Mac: strangers could use it
- Argo CD on AKS: the page needs its own

## Consequences

- Nobody looks at a version in a cluster before production. The local copy and the checks do that work
- A rollback undoes no migration
