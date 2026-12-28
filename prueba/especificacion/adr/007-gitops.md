# ADR-007: GitHub Actions publishes, Argo CD deploys

**Status:** accepted, changed twice on 2026-12-26. First: a development environment in a cluster, and production only from the branch `release`. Then, decided by the person who delivers: CI runs all checks in `release` too, publishes the images of production from there, and production deploys those. On 2026-12-28 the same person added a second way to run development: "Development with its backend on AKS". Passwords: [ADR-006](006-secrets.md).

## Context

There is a local copy for the developer, a development and a production-like environment, all on one Mac. GitHub cannot reach that Mac, and the repository is public.

## Decision

| | Local copy | Development | Production-like |
|---|---|---|---|
| Runs on | Docker Compose, `./run.sh` | `kind` cluster `northgate-dev` | `kind` cluster `northgate-prod` |
| Images | Built from the working copy | `main-<sha>`: the ones CI built and tested in `main`, by digest | `release-<sha>`: the ones CI built and tested in `release`, by digest |
| Data and passwords | Its own, disposable | Its own, disposable | Its own, kept between releases |
| Argo CD follows | Nothing | The branch `deployed/dev` | The branch `deployed/prod` |
| A new version arrives | At once | After every push to `main` that passes, without a person | After a person merges `main` into `release`, and all checks pass there |

1. A person merges a pull request from `main` into `release`. That is the approval, and the only one.
2. CI runs all checks for that commit of `release` and publishes the same images that it tested (E08).
3. CI writes their digests in `deployed/prod`, with the folder `deploy/` of that commit (E28). Argo CD does the rest (E09).
4. To roll back, a person puts an earlier version back in `deployed/prod`. Nothing is built. `release` is not reverted.

`release` is one branch that stays. It only receives commits of `main`, so a correction also goes to `main` first. Each release gets a Git tag. `deployed/dev` and `deployed/prod` have only what runs, one commit for each version, and only CI and a rollback write there. GitHub Actions never connects to a cluster.

### Development with its backend on AKS

Decided by the person who delivers on 2026-12-28, for E34. It ran on AKS for the first time on the same day: both halves were healthy, and the API answered through the tunnel. A quote, a policy, an endorsement, a new version and a rollback were seen there the same day. The end of the 24 hours was not. [E35](../stories/E35.md) has the list. The two local environments do not change.

- An Argo CD in a third local cluster follows `deployed/dev` with two applications: the page in that cluster, and the backend in a namespace of AKS. The page waits until the backend has the image of the same commit.
- Argo CD and the tunnel enter AKS with two accounts of the cluster, with few rights and tokens of at most 24 hours. So it delivers by itself for a day at a time, while the Mac is awake.
- The browser sees one origin. The requests go through `kubectl port-forward` in two pods, so AKS has no public entry (ADR-008). The login is Entra ID.
- GitHub still connects to no cluster.

**Changed by the same person on the same day, for E35: production, and not development, has its backend on AKS.** Development ran there once before, on 2026-12-28. With both on one AKS, one failure would stop both, and the subscription allows only one AKS in a region.

- The same two halves, accounts and tunnel follow `deployed/prod`. So a new version needs a merge into `release`, as in the local production.
- The local production stays possible. It has its own data, and a rollback of `deployed/prod` changes both.
- Until E35 is on `main`, the part above is what runs. Nobody has seen production on AKS.

| Rejected | Why |
|---|---|
| Argo CD on AKS | The page would need a second one, and nothing would hold back the page until its backend works |
| A public address for the backend | A certificate, a rule for the own address, and an entry from the internet |
| The access of the person for Argo CD | It can do everything in the cluster |
| Tests with a cluster in CI | `publish` would wait for them, also for the local environments |

## Rejected

| Option | Why |
|---|---|
| Production runs the images of `main`, and CI skips `release`. Designed first by the AI planner | The person who delivers decided otherwise: the branch of production has its own checks and its own images. It had fewer runs, and one image for both environments |
| CI writes the digests in `release` | The protection refuses the push. If it did not, the tip of `release` would be a commit that nobody tested, or, with another token, one more to test and publish, without an end |
| A second pull request with the digests | Two approvals for one release, and somebody has to wait for the first run to start the second |
| Argo CD follows `release` and takes the image by its tag | The commit is there before its image: Argo CD would try it before the checks end, also when they fail. A tag can move |
| A release commit proposed by the workflow, as designed first | It was needed because the digests were in `release`. Now a normal merge is enough, and no workflow needs the right to open pull requests |
| A rollback with a revert in `release` | It needs a complete run and new images, and the next release leaves out the reverted changes without a message |
| A second approval before `deployed/prod`, with an environment of GitHub | One person delivers. It is one setting if that changes |
| A deploy command | Simple, but nobody notices a manual change in the cluster |
| A GitHub runner on the Mac | The repository is public: a wrong workflow could run code of a stranger on it |
| Production from `main`, as decided first | Everything that is merged is one click from production, and Git does not show what was released apart from what is only finished |
| One branch for each release, `release/1.0` | Useful to support several versions at once. Here only one runs |
| Argo CD Image Updater | One more program, and it needs the right to write in Git. The workflow already knows the digests |
| A stored token for the workflow | It does not end, and could change the workflows. The token of the run is enough: `deployed/prod` has no workflows |
| Both environments in one cluster, in two namespaces | Less memory, but a mistake in the cluster or in Argo CD reaches both |

## Consequences

- Git shows what was approved, by whom and when (`release`), and what runs and since when (`deployed/prod`)
- **The image of production never ran in development.** The code did, and E23 checks that development has that commit when it is released. The files of the build are fixed by lock files and digests, but two builds are not guaranteed to be equal, so the proof for production is its own complete run
- A release takes about 45 to 60 minutes after the merge, estimated, and one that fails there changes nothing. A rollback takes minutes
- The same code is verified three times: in `main`, in the pull request and in `release`
- Whoever may write in the repository can also write in `deployed/prod`. Today that is one person
- One more system to run and explain
- A rollback does not undo a migration, so each migration must work with the previous version, and the migrations of the previous version must accept a database that has more of them (E09)
- Two clusters need more memory. About 5.7 GiB together at rest, and 6.6 GiB if both update (E22). Either one can be stopped
- It shows the release process, not high availability: everything is on one machine

**A rule that needs a person.** Rule 7 of `.claude/rules/containers.md` says "One image runs in every environment", and no story changes that file. The exact new words are in "A person does this, never an agent" of [S40](../stories/S40.md), with the command that shows if it is done. Until then this decision goes first, because it is of the person and later.

## Reconsider when

GitHub can reach the cluster, two versions must be supported at once, or more people can write in the repository: then only CI should write in `deployed/prod`, with an app of its own.
