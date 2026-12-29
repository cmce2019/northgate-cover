# Run on Kubernetes

- `extras/deploy/cluster.sh create northgate` runs the whole application in a local `kind` cluster, and prints its address.
- `extras/deploy/cluster.sh delete northgate` deletes the cluster and its images. The data ends with it.
- `extras/deploy/environment.sh create dev` and `extras/deploy/environment.sh create prod` run the version that the branch `deployed/dev`
  or `deployed/prod` names, with Argo CD. To go back: "Roll back" below. For local use only: one node, one database, no HTTPS.
- Delivering for the first time? Do [The first delivery](#the-first-delivery), from its first step to its last.

## What is needed

Docker (any engine), `kind` 0.33, `kubectl`, `helm`, `git`, `curl` and `perl`. At least 2,500 MiB of memory for Docker, besides
what else runs, and 3,200 MiB for an environment with Argo CD. Colima has 2 GiB when nobody says more. The first `create`
downloads images and charts.

At least 3 processors for Docker, for one environment or for both. The first `create` also works with 2, but then a later
version of production cannot start: during an update the old and the new pods run beside each other. Colima has 2 when nobody
says more.

Both environments at once need about 5.8 GiB of memory for Docker, estimated and not measured. `extras/deploy/check-release.sh`
needs Git 2.38 or later.

## Commands

| Command | What it does |
|---|---|
| `extras/deploy/cluster.sh create <name>` | Creates the cluster if there is none, builds the images, runs the migrations and starts everything. A second time it keeps the data, the passwords and the port |
| `extras/deploy/cluster.sh delete <name>` | Deletes the cluster, our images of it and its files in `.local/`. It needs only Docker, `git` and `perl`. Without a cluster it only removes what is left |
| `extras/deploy/cluster.sh agents <name>` | Prints the passwords of the two agents, one line each. It only reads. It needs only Docker, `kubectl` and `git` |

The port is 28080, plus `HARNESS_SLOT` if it is set. The access to the cluster is in `.local/kind-<name>.kubeconfig`, never in
`~/.kube/config`.

The files of one cluster in `.local/` are three:

| File | What it is |
|---|---|
| `kind-<name>.kubeconfig` | The access to the cluster |
| `kind-<name>.log` | The output of the last step that ran to its end. A failed step prints it |
| `kind-<name>.id` | Empty. It only tells the harness that there may be a cluster |

```sh
kng() { kubectl --kubeconfig .local/kind-northgate.kubeconfig --context kind-northgate --namespace northgate "$@"; }
kng get pods
kng logs job/migrations
```

The demo agents `agent-a` and `agent-b` have passwords that the first `create` makes at random
([ADR-006](../../prueba/especificacion/adr/006-secrets.md)). To see them, and then log in at the address that `create` printed:

```sh
extras/deploy/cluster.sh agents northgate
```

## Environments

In an environment the cluster runs what Git says, not what is in your checkout. The branch `deployed/prod` has the folder
`deploy/` and the digests of three images, and Argo CD follows it ([ADR-007](../../prueba/especificacion/adr/007-gitops.md)).

Development is the same with `dev`: the cluster `northgate-dev`, the port 28180 plus `HARNESS_SLOT`, the branch
`deployed/dev`, which a green run of `main` writes, and one instance of the API.

| Command | What it does |
|---|---|
| `extras/deploy/environment.sh create dev`, `extras/deploy/environment.sh create prod` | Creates the cluster `northgate-dev` or `northgate-prod` with the gateway and Argo CD, waits until the version works and prints its address. A second time it keeps the data, the passwords and the port |
| `extras/deploy/environment.sh delete dev`, `extras/deploy/environment.sh delete prod` | Deletes the cluster and its files in `.local/`. **The data ends with it** |
| `extras/deploy/environment.sh agents dev`, `extras/deploy/environment.sh agents prod` | Prints the passwords of the two agents, one line each. It only reads |

- The port of production is 28280, plus `HARNESS_SLOT` if it is set.
- The first `create` takes about 5 minutes, and with a slow network more than 20.
- Until there is a release, `create prod` says so and creates nothing.
- Argo CD reads the repository of `origin` over HTTPS, without a login, so the repository has to be public. With another kind of
  `origin`: `--repository <address>`.
- A new version in `deployed/prod` arrives by itself. A change of an object by hand is corrected by itself.
- After a change of `extras/deploy/argocd/`, run `create` again. A version cannot change that folder.
- The clusters `northgate-dev` and `northgate-prod` belong to their environments: `cluster.sh` refuses both. The option
  `--cluster` is only for the tests: never use one name for two environments.

The access to the cluster is as above, with `northgate-prod` or `northgate-dev` in place of `northgate`.

### Both at once

- Both fit in a Docker with 7.7 GiB, estimated, but not beside `./verify.sh`. `create` compares only what Docker has in total,
  and does not see another cluster that runs. `docker stats --no-stream` shows what runs.
- To stop one and keep its data: `docker stop northgate-dev-control-plane`. Later: `docker start northgate-dev-control-plane`.
  If it does not work by itself: `extras/deploy/environment.sh create dev`.
- 3 processors are enough for both, because each cluster counts all processors of the machine as its own. How fast both are
  together was not measured.

### The page of Argo CD

It is reached only through `kubectl`, from this machine. The user is `admin`. In each block, the line before the last one
shows the password, and the last command keeps running. Then open the address. The certificate is one that Argo CD made
itself. The password has no end of line, so zsh shows a `%` behind it, which is not part of the password.

The page shows no `ReplicaSet` and no `Pod`, and its view of the pods is empty. That is no error: it shows only the kinds
that `argocd/` allows. To see the pods: [Why a version failed](#why-a-version-failed).

Production, at `https://localhost:8443`:

```sh
kubectl --kubeconfig .local/kind-northgate-prod.kubeconfig --context kind-northgate-prod -n argocd get secret argocd-initial-admin-secret -o 'jsonpath={.data.password}' | base64 -d
kubectl --kubeconfig .local/kind-northgate-prod.kubeconfig --context kind-northgate-prod -n argocd port-forward service/argocd-server 8443:443
```

Development, at `https://localhost:8444`, so that both pages can be open:

```bash
kd() { kubectl --kubeconfig .local/kind-northgate-dev.kubeconfig --context kind-northgate-dev "$@"; }
kd -n argocd get secret argocd-initial-admin-secret -o 'jsonpath={.data.password}' | base64 -d
kd -n argocd port-forward service/argocd-server 8444:443
```

## The first delivery

Ten steps, in this order. Each one says what has to be seen, and what to do if it is not. Run every block in a terminal at
the root folder of the clone. On 2026-12-27 one release went through GitHub into production, with an earlier version and
before development existed. On 2026-12-28 step 2 was seen: CI wrote `deployed/dev`. The cluster of development was created
in 4 min 37 s from a copy just cloned from GitHub, without a login in a browser, and an update reached production once
Docker had 3 processors. Not done yet: a rollback of production, the refused pushes and the tag. What GitHub shows or
offers in them is from its documentation. If it differs, stop and write it down.

**Before.** If you see `(END)`, press `q`.

- **The Docker.** A cluster is only in the Docker that created it, and each new terminal can ask another one. With a Colima
  profile, first run this in **each** new terminal: `export DOCKER_HOST="unix://$HOME/.colima/<profile>/docker.sock"`.
  `docker context use` does not help where the shell sets `DOCKER_HOST`. Then:

  ```bash
  docker info --format '{{.Name}} {{.NCPU}} {{.MemTotal}}'
  docker ps --all --filter 'name=-control-plane' --format '{{.Names}} {{.Status}}'
  ```

  To see: the right machine, at least 3 processors, and at least `6300000000` of memory for both environments, or
  `3400000000` for one alone. With less: "Docker has fewer than 3 processors" and "Docker has less memory" in
  [When something goes wrong](#when-something-goes-wrong), **before** step 3. `create` does not see that another cluster needs
  memory too.
- **If a script says `There is no cluster` and you created it,** or that another program uses the port, look at the Docker
  first. Do not run `create`: it could make a second, empty cluster in the wrong one.
- **The folder.** Ask every Docker that you use. If one shows `northgate-prod-control-plane`, go on with "Production exists
  already". If none does: a new clone, without `--depth` or `--single-branch`, whose `origin` is the repository on GitHub, and not a worktree. Only the folder that
  creates a cluster can use and delete it, so keep it.

**Production exists already.** Do **not** make a new clone, and never delete the cluster for this list.

- Use the folder that created it: `git switch main`, then `git pull --ff-only`. Every command about production needs the
  Docker of production. Development can be in the same one, if it has the memory for both, or in another one: then use a
  terminal for each.
- All steps stay, except the first push of step 4. Until step 5 production runs its old version, where the login in a
  browser may fail.
- In step 5 it gets the new version by itself. In step 6 `create prod` keeps the data, the passwords and the port, which can
  be another one than 28280.
- The list of step 8 then has more than two lines.
- If you also used Terraform in this folder before it moved to `extras/infra/`, move its local files there by hand first, as
  [A temporary AKS cluster](../infra/aks/README.md) says.

Then, in the folder that you use. With the Git hooks on, each `git push` first runs `./verify.sh`, which takes long:

```bash
git remote get-url origin
git rev-parse --git-dir
git config --get core.hooksPath
echo "HARNESS_SLOT: ${HARNESS_SLOT:-not set}"
```

To see: the address of the repository on GitHub, `.git`, no line for the third command, and `HARNESS_SLOT: not set`. If
not: a new clone has all this. In the folder of production, `git config --unset core.hooksPath` turns the hooks off, and
`unset HARNESS_SLOT` the slot. [What is needed](#what-is-needed) names the programs.

1. **The rules.** On GitHub, in "Settings", "Rules", "Rulesets": add the required check `verify-cluster` to the rules of
   `main` and of `release`. In "Settings", "Actions", "General": turn on "Require approval for all external contributors",
   recommended. Never require `verify-arm64`, `publish` or `deploy (deployed/*)`: a pull request skips them, and GitHub counts
   that as passed.

   To see: both rules list `verify-cluster`. If GitHub does not offer it: it does so after its first run, so come back during
   step 2. If there are no rules at all: the table of "A person does this" in [E28](../../prueba/especificacion/stories/E28.md)
   has them.

2. **Development gets its version.** Wait until the run of `main` on GitHub is green, also its job `deploy (deployed/*)`,
   about 75 minutes. Then look at what it wrote:

   ```bash
   git fetch origin
   git log -1 --format='%H' origin/main
   git log -1 --format='%h %s' origin/deployed/dev
   git ls-tree --name-only origin/deployed/dev
   git diff --stat origin/main:extras/deploy origin/deployed/dev:deploy
   ```

   To see: a long commit, then `Deploy` with the same one, then only `deploy`, then only
   `overlays/dev/images/kustomization.yaml`.

   If not: stop, and create no cluster. If a job is red: [If the job deploy fails](#if-the-job-deploy-fails). If `main` got a newer
   commit meanwhile, wait for its run and look again. If the run is green and `publish` was skipped, the repository is not
   public.

3. **Start development.** It took 5 minutes for production on 2026-12-27, with nothing downloaded
   before. With a slow network it can take more than 20: do not close the terminal. It ends with the address.

   ```bash
   extras/deploy/environment.sh create dev
   ```

   ```bash
   extras/deploy/environment.sh agents dev
   ```

   To see: `Northgate Cover: http://localhost:28180`, then one line for `agent-a` and one for `agent-b`, each with its
   password. Open the address and log in as `agent-a`. The header says `Working as Alba Marsh`.

   If `create` fails, its message says why. Correct that and run it again: it goes on. If it says that Git did not answer and
   `origin` uses a name of your own SSH settings, add `--repository` with the `https` address. More in
   [When something goes wrong](#when-something-goes-wrong).

   Compare each image of our three with the digest in Git:

   ```bash
   kubectl --kubeconfig .local/kind-northgate-dev.kubeconfig --context kind-northgate-dev -n northgate get pods -o 'custom-columns=POD:.metadata.name,IMAGE:.spec.containers[0].image'
   git show origin/deployed/dev:deploy/overlays/dev/images/kustomization.yaml
   ```

   To see: the text after `@` of `api`, `web` and `keycloak` is the `digest` of the same name in the file. The pod of
   `migrations` has the one of `api`. If not: do not go on. Run `git fetch origin` and both commands again, in case a new
   version just arrived. If it stays different, something else wrote in the cluster or in the branch.

4. **The first release.** Ask if `main` may go into `release`:

   ```bash
   git fetch origin
   extras/deploy/check-release.sh
   ```

   To see: `Commits of this release:` and a list, sometimes with new migrations.

   If not: `Refused:` says what to do. `Nothing to release` means that `release` has it already: go on with step 5.

   Only if it says `Refused: there is no origin/release`, GitHub has no branch `release` yet, and one push makes it. **It
   starts the first release and cannot be undone.** That release has no pull request: go on with step 5, and add the check `release` in step 7. If a rule refuses the
   push: step 1 of "A person does this" in [E28](../../prueba/especificacion/stories/E28.md).

   ```bash
   git push origin 'origin/main:refs/heads/release'
   ```

   Else open a pull request on GitHub from `main` into `release`, and wait for `verify`, `verify-cluster` and `release`,
   about 75 minutes. Add the check `release` to the rules of `release`. GitHub blocks the merge until the run of `main` for the
   same commit has ended too, also when the checks of the pull request are green. Merge with "Create a merge commit": **this is the approval.** Until then
   merge nothing into `main`. If a check is red, read its log, and do not merge.

5. **Production gets its version.** Wait until the run of `release` is green, also its job `deploy (deployed/*)`, about 75
   minutes. Then the same look:

   ```bash
   git fetch origin
   git log -1 --format='%H' origin/release
   git log -1 --format='%h %s' origin/deployed/prod
   git ls-tree --name-only origin/deployed/prod
   git diff --stat origin/release:extras/deploy origin/deployed/prod:deploy
   ```

   To see: the long commit of `release`, `Deploy` with the same one, only `deploy`, and only
   `overlays/prod/images/kustomization.yaml`.

   If not: stop, and create no cluster. If a job is red: [If the job deploy fails](#if-the-job-deploy-fails).

6. **Start production.**

   ```bash
   extras/deploy/environment.sh create prod
   ```

   ```bash
   extras/deploy/environment.sh agents prod
   ```

   To see: `Northgate Cover: http://localhost:28280` and the two passwords. Open it in a private window, because both
   environments share the cookies of the browser. Log in as `agent-a`. Then compare the images:

   ```bash
   kubectl --kubeconfig .local/kind-northgate-prod.kubeconfig --context kind-northgate-prod -n northgate get pods -o 'custom-columns=POD:.metadata.name,IMAGE:.spec.containers[0].image'
   git show origin/deployed/prod:deploy/overlays/prod/images/kustomization.yaml
   ```

   To see: the same digests, as in step 3. If `create` or the look fails: as in step 3. What Argo CD does:
   [The page of Argo CD](#the-page-of-argo-cd).

   **You can stop here.** Both environments work. Steps 7 to 10 can be another day.

7. **A second release, with a small change.** In `README.md`, "Run on Kubernetes", the sentence with *To complete by the
   person who delivers* becomes what you have seen, with at most 15 words more than the old sentence and no block of code: a
   test allows 250 words for the section. Start a branch:

   ```bash
   git fetch origin
   git switch -c seen origin/main
   ```

   Change the sentence, save the file, and run:

   ```bash
   git commit -am 'README: what was seen on GitHub' && git push -u origin seen
   ```

   Open a pull request from `seen` into `main`, and merge it when its checks are green. Development should get it without
   anybody doing something. Then steps 4 and 5 again, and production should get it by itself. Four runs, each about 75
   minutes.

   To save a run, open the pull request into `release` at once. Only its check `release` is red, with
   `deployed/dev does not have`, until development has the version. Then "Re-run failed jobs" of that check.

   To see, after each of the two runs: `Deploy` with the new commit, first for `dev` and then for `prod`.

   ```bash
   git fetch origin
   git log -1 --format='%h %s' origin/deployed/dev
   git log -1 --format='%h %s' origin/deployed/prod
   ```

   If not: as in steps 2 and 5.

8. **Roll back once,** with [Roll back](#roll-back), the first block. Take the first line below the
   newest one that names another commit: a repeated job writes the same version twice.

   To see: the newest line of `deployed/prod` is `Roll back to` and that commit, and some minutes later the images of the pods
   of production are the ones of that version (the two commands of step 6).

   Then bring the version back: on GitHub, in the last run of `release`, "Re-run" of the job `deploy` alone. If the page does
   not offer it, "Re-run all jobs". Nobody has tried either on GitHub.

   ```bash
   git fetch origin
   git log -1 --format='%h %s' origin/deployed/prod
   ```

   To see: `Deploy` with the commit of that run. If not: the job says why.

9. **What must be refused.** If the rules are wrong, this push is accepted and starts a release that cannot be taken out of
   `release`. So first look in "Rulesets" that `release` requires a pull request and has no exception. A push into
   `release`, here of a commit without a change:

   ```bash
   git fetch origin
   commit=$(git commit-tree 'origin/release^{tree}' -p origin/release -m 'Try a push without a pull request') && git push origin "${commit}:refs/heads/release"
   ```

   To see: an error of GitHub about its rules. If it is accepted, cancel the run at once, and correct the rules.

   Then a commit that is not in `main`, on a branch of its own:

   ```bash
   git fetch origin
   commit=$(git commit-tree 'origin/main^{tree}' -p origin/main -m 'Try a commit that is not in main') && git push origin "${commit}:refs/heads/try-release"
   ```

   Open a pull request from `try-release` into `release`. **Never merge it, also when it is green.** To see: the check
   `release` is red with `is not in main`. Then cancel every run of `try-release`, which would take about 75 minutes, close
   the pull request, and delete the branch:

   ```bash
   git push origin --delete try-release
   ```

10. **The tag.** Look first:

    ```bash
    git fetch origin
    git log -1 --format='%h %s' origin/release
    git tag --list v3.0
    git ls-remote --tags origin v3.0
    ```

    To see: the merge commit to name, and no line for the tag. A line of the last command: GitHub has the tag already, so
    stop. Only `v3.0` from the one before it: the tag is only in this clone, and `git tag -d v3.0` removes it. **The next
    block cannot be undone:** the rules let nobody move or delete a tag.

    ```bash
    git tag -a v3.0 origin/release -m 'v3.0'
    git push origin v3.0
    ```

    To see: `[new tag]`. If the push is refused, the message of GitHub says which rule.

**Time:** each run takes about 75 minutes, measured for `main` on 2026-12-28. The rest is calculated from it. One after another they
are seven, about 9 hours: one each in steps 2, 4 and 5, and four in step 7 (the pull request into `main`, `main`, the pull
request into `release`, `release`). With both pull requests into `release` opened at once, the first one during step 2, the
time is the one of five, about 6.5 hours. After step 6 both environments work, about 3 to 4 hours after the last merge.
If the tag has to be there before steps 7 to 9, it goes on the first release.

**If there is time,** after the list and not a step: restart Docker with both environments, and look at `docker stats --no-stream`. Run
`extras/deploy/environment.sh delete dev`, which deletes the data of development, after which production still answers with its data.
Cancel a run while its job `deploy` works ("A person does this" in [E28](../../prueba/especificacion/stories/E28.md), step 5).

## A release

For every release after the first one:

1. Development runs the version, and somebody has looked at it.
2. `git fetch origin` and `extras/deploy/check-release.sh`. It lists the commits and the new migrations. A rollback does not undo a
   migration.
3. A pull request from `main` into `release`. Only merge one whose source is `main`, or a branch at an older commit of it
   ("Release an older commit" in [E23](../../prueba/especificacion/stories/E23.md)). A pull request brings its own workflows.
4. "Create a merge commit", never "Squash": after a squash the next release can have conflicts. The way out is "Correct
   `release`" in [E23](../../prueba/especificacion/stories/E23.md).
5. The job `deploy` writes the version in `deployed/prod`, and Argo CD does the rest.

[E23](../../prueba/especificacion/stories/E23.md) also says which of these rules GitHub enforces, and which are only agreed.

## Roll back

Puts an earlier version into `deployed/prod`. Nothing is built, and the data stays: a migration is never undone, and each one
works with the version before. Go back one release. Further back nobody promises that it works.

For `deployed/dev`, so after a message of a run of `main` or of `create dev`, do not use the first block, which changes
production: use the one under "Development" at the end of this part.

First:

1. Cancel a run of `release` that is not finished, and wait until it has ended. Else it puts its version there. A cancelled run
   can have written its version just before it ended, so only then go on.
2. Do not repeat the run of the version that you take back.

Then, in any checkout. The second command shows one line for each version, the newest first. Take the **first, short** word of
the line that you want. Never the long commit behind `Deploy`: that is the source, with images that do not exist. Change only
`<commit>`, both times:

```bash
git fetch origin
git log --format='%h %ad %s' origin/deployed/prod
commit=$(git commit-tree '<commit>^{tree}' -p origin/deployed/prod -m 'Roll back to <commit>') && git push origin "${commit}:refs/heads/deployed/prod"
```

- A push with nothing before the `:` deletes the branch, and the list of versions with
  it. With `&&`, nothing is pushed when the first part fails. zsh needs the braces of `${commit}`.
- If the push is refused, a version arrived meanwhile: run the first two commands again, look at the list, and repeat the last one.
- The cluster runs the earlier version within some minutes.
- **Do not revert `release`.** Git takes the commits of a reverted merge as already merged, so the next release would leave them
  out, without a message. The correction goes to `main`, and then to `release` with a normal pull request.
- `release` says what was approved, and `deployed/prod` what runs and since when. After a rollback they differ, on purpose.

If the message of the job `deploy` sent you here, take a version whose commit is still in `release`:
[If the job deploy fails](#if-the-job-deploy-fails), point 3. An ordinary rollback does not need this.

**Development**

The same for `deployed/dev`. First cancel a run of `main` that is not finished, and wait until it has ended, and do not
repeat the run of the version that you take back. The correction goes to `main`, and the next merge brings its version.

Take the **first, short** word of the line. Never the long commit behind `Deploy`: that is the source, with images that do not
exist. Change only `<commit>`, both times:

```bash
git fetch origin
git log --format='%h %ad %s' origin/deployed/dev
commit=$(git commit-tree '<commit>^{tree}' -p origin/deployed/dev -m 'Roll back to <commit>') && git push origin "${commit}:refs/heads/deployed/dev"
```

- After a refused push, repeat as above.
- In both blocks, `<commit>` is from the list of the same branch. One of the other branch names images that do not exist:
  the running version goes on, and each later run fails. The way out is the same block again, with the line below the wrong one.

If the message of the job `deploy` sent you here, take a version whose commit is still in `main`:
[If the job deploy fails](#if-the-job-deploy-fails), point 3. An ordinary rollback does not need this.

In a clone with the Git hooks of this repository, each of these pushes first runs `./verify.sh`, which takes long.

## When something goes wrong

**One rule: on this machine run the same command again. In Git put back a version that worked.** `create` finishes the work and
keeps the data and the passwords, and `delete` finishes deleting. **Only `delete` deletes:** `create` never removes a cluster.
If a `create` of `cluster.sh` fails again in the same way and the reason cannot be corrected: `delete`, then `create`, which
loses the data. With an environment, do that only if nobody needs its data.

A step that creates, starts or removes the node runs to its end, also after Ctrl-C, a closed terminal or a kill of the script.
The next command waits for it, at most 30 s.

Both scripts. With an environment, `delete` loses its data too, so first make sure that nobody needs it:

| What happened | What to do |
|---|---|
| Error, Ctrl-C, closed terminal or kill, in any step of `create` or `delete` | Run the same command again |
| Ctrl-C while the node is made or removed, and the command does not end at once | It ends when the step has ended, after some seconds |
| `kind` itself was killed, or Docker or the machine stopped, while the node was made, and `create` fails | `delete`, then `create`. The cluster was not complete yet, so nothing is lost |
| "Docker is still removing the old cluster" | Run the same command again. If it stays so: `delete` |
| "Docker still shows the container ... after 60 s" | The message has the answer of Docker. Correct that, or start Docker again, and run `delete` again |
| "Docker does not describe the container" | Run the same command again. Do not remove that container by hand: it can have data |
| Another `create` or `delete` of this checkout is still running | Wait until it has ended. After a kill of only the script, its `helm` can go on for 5 minutes, and for 10 while it installs Argo CD |
| Docker does not answer | Start it, or correct `DOCKER_HOST` |
| Another program uses the port | `lsof -nP -iTCP:<port> -sTCP:LISTEN` names it. Stop it, or set another `HARNESS_SLOT` if there is no cluster yet |
| Docker has less memory than the message asks for | Give it more. With Colima: `colima stop --profile <profile>`, then `colima start --profile <profile> --memory 4`, or `--memory 8` for both environments. Without a profile of your own it is `default`. This stops everything in that Docker for some minutes, also production. The data stays |
| A workload does not become ready, with `cluster.sh` | The list of pods above the message often says why: `OOMKilled`, `Pending` or `ErrImagePull` |
| No network | `create` again when it is back |
| The job migrations failed, with `cluster.sh` | The API was not changed. The message has the command that shows the log. Correct the data, then `create` |
| The gateway did not accept an object | The message has the reason. A wrong snippet stops every later change of the gateway |
| Docker or the machine started again | It works by itself. If not, `create` |
| `.local/` is gone | `create` and `delete` work |
| Another checkout created the cluster | Run `delete` there. If that folder is gone: the next part |
| `DOCKER_HOST` names another Docker than before | The first cluster keeps its data, but the command does not see it there: use the Docker that created the cluster. `delete` on another one then ends without an error and without a message, removes the files of `.local/`, and the cluster stays. `docker ps --all --filter 'name=-control-plane'` shows it. `create` with the right Docker writes the files again |

Do not change the branch while `create` of `cluster.sh` works, which builds from your checkout. If it happened: `create` again.

Only an environment:

| What happened | What is there | What to do |
|---|---|---|
| `create` ended with an error of the version | The cluster, with what Argo CD says | The reason is outside of Git, such as the registry, the network or a full disk: correct it, and `create` again. It is in the version: "Roll back", or wait for the next one |
| A version failed later | The old version answers | The same |
| Docker has fewer than 3 processors: a new version does not start, and `kp -n northgate get events` says `Insufficient cpu` ([Why a version failed](#why-a-version-failed) has `kp`) | The old version answers | Give Docker 3 processors. With Colima: `colima stop --profile <profile>`, then `colima start --profile <profile> --cpus 3`. Without a profile of your own it is `default`. This stops everything in that Docker for some minutes. The data stays. Then `create` again |
| The version that was put back does not work either | The last one that worked goes on answering | An earlier one, with the same commands |
| `create` says that Argo CD is still trying | The old version, or none yet | `create` again: it goes on waiting |
| `create` says that there is no release yet, or no version yet | Nothing changed | Wait for the first release. With `dev`: wait until the run of `main` is green, also its job `deploy`. It needs no release |
| `create` says that Git did not answer | Nothing changed | Check the network, and that the repository is public. The question uses no login, proxy or certificate authority of this machine, neither from your configuration of Git nor from variables such as `HTTPS_PROXY`, because Argo CD has none of them. So `git ls-remote` by hand can work where it fails. An environment does not work behind a proxy that everything has to use, nor with a certificate authority of a company |
| `kind` itself was killed, or Docker or the machine stopped, while the node was made | A node that is not complete, without data | `create` fails again. **Only if no version ever ran there:** `delete`, then `create` |
| `create` fails again in the same way, and it is neither the version nor something outside | | **Only if nobody needs the data:** `delete`, then `create` |

### The logs of the API

`./logs.sh dev`, at the root folder, copies the logs of every API pod of development into `logs/applog.txt`. It only reads.
"Search and logs" of the [main README](../../README.md) has examples for the file.

It can have less than what a pod has written. Kubernetes gives only the newest log file of a container, 10 MiB by default.
After a restart inside a pod it gives the log of the container that runs now. For the one before, with the name of the pod:
`kubectl --kubeconfig .local/kind-northgate-dev.kubeconfig --context kind-northgate-dev -n northgate logs <pod> --container api --previous`.

### If the job deploy fails

The job is `deploy (deployed/*)` in the run on GitHub. These points are for both environments. For development, read `main`
and `deployed/dev` in place of `release` and `deployed/prod`. The message of the job says the way out.

1. Run it again: "Re-run failed jobs" of the last run of `release`, for 30 days. If the page does not offer it after a
   cancelled run: "Re-run" of the job `deploy`. After 30 days: the next release. If the job `publish` failed, the same within
   one day, and later "Re-run all jobs".
2. After a rollback do not repeat it, except to bring back the version that was taken back.
3. The message says that the commit of the run does not come after the one that runs, or that the branch does not say which
   commit it has, or `Not Found` again and again: [Roll back](#roll-back) to a version whose commit is still in `release`, and
   then do point 1. Take a line `Deploy <commit>` of the list: after `git fetch origin`,
   `git branch --remotes --contains <commit>` shows `origin/release` if it is still there. Until then every later release
   fails too. The long commit is only for this question: [Roll back](#roll-back) needs the short one. A commit with 40 zeros in the message is the example of `main`: somebody put a commit in the branch that is no
   version of it.
4. The message says that it may have changed the branch: look with the two commands in it. If the version is there, nothing
   is left to do.
5. Never move `release`.

### Why a version failed

`create` shows what Argo CD says, and so does the page of Argo CD. A version that fails does not replace the one that runs.

```sh
kp() { kubectl --kubeconfig .local/kind-northgate-prod.kubeconfig --context kind-northgate-prod "$@"; }
kp -n argocd get application northgate -o yaml
kp -n northgate get pods
kp -n northgate logs job/migrations
```

The same for development:

```bash
kd() { kubectl --kubeconfig .local/kind-northgate-dev.kubeconfig --context kind-northgate-dev "$@"; }
kd -n argocd get application northgate -o yaml
kd -n northgate get pods
kd -n northgate logs job/migrations
```

After Argo CD gave up with a version it corrects no change by hand either, until another version arrives or `create` runs again.

### A migration that fails

The old version goes on. Nobody changes a migration that is in `main`, and a correction with a later number does not help,
because Flyway runs the failed one first. Do not release that commit: `extras/deploy/check-release.sh` does not see that it failed.
For development: `extras/deploy/environment.sh delete dev` and then `extras/deploy/environment.sh create dev`, which starts empty and with
new passwords.

### The folder that created the cluster is gone

Only the folder that created a cluster may use and delete it. When that folder was moved or deleted, no command of these scripts
does it. First make sure that nobody needs the cluster: `docker ps --filter name=<name>-control-plane` shows its node, and
`docker inspect --format '{{json .Mounts}}' <name>-control-plane` has `northgate-checkout-` with a hash of the path of the folder
that created it, the same text as `printf '%s' <path of that folder> | git hash-object --stdin`. Ask the people who share this
Docker.

The next command deletes the cluster and all its data:

```sh
kind delete cluster --name <name>
```

While a cluster works, nothing watches its port: a program that takes it later answers at the address until `create` runs again.

The images that `cluster.sh` builds have the commit in their tag. A change that is not committed is built, but its pods are not replaced.

## Folders

| Folder | What is in it |
|---|---|
| `gateway/` | Gateway API 1.7.0 and the values of the chart of NGINX Gateway Fabric 2.9.2 |
| `base/` | The manifests. The label `northgate.dev/step` says when `cluster.sh` applies each one, and the annotation `sync-wave` when Argo CD does |
| `overlays/local/` | The configuration of `kind`, for every cluster, and the images of this machine |
| `overlays/dev/` | The same as `overlays/prod/` for development, with one instance of the API and a `login.json` that gives the page the name `Development` |
| `overlays/prod/` | The images by their digests, and the setting of the migrations for a rollback |
| `argocd/` | Argo CD: the values of its chart, its namespace and what it follows in each environment |
| `check-release.sh` | Says whether a commit may enter `release` |

`common.sh` has what `cluster.sh` and `environment.sh` share.

`base/snippets.yaml` does in the gateway what `prueba/src/frontend/nginx/default.conf` does with Compose. A change of an
error, a limit or an address of the login changes both.

## Known differences with Compose

- **Errors with HTML,** from the default server of the gateway, which answers before it knows the `Host`. Compose gives `400`
  `MALFORMED_REQUEST`, except in the last row. No browser sends these, except an address that is too long.

  | Request | Gateway |
  |---|---|
  | A first line or a `Host` that Nginx cannot read, or a header that is too long before `Host` | `400` |
  | An address of more than about 8 kB | `414` |
  | `HTTP/2.0` or `HTTP/9` in the first line | `505` |
  | `HTTP/1.0` without `Host` | `404`. Compose serves it |

- A body that Nginx cannot read while it passes it on, such as a wrong chunk, gets `400` with HTML: replacing `400` there would
  also replace the errors of the API.
- **One gateway pod.** When it is deleted or its node starts again, nothing answers for about 15 s.
- **Without the database, every address below `/api` gives `503`,** also the health: the API pods are not ready without it. The
  page and the login still open.
- The limit is counted by the one pod of the gateway. With several, each one would have its own count.
- It is not high availability: one node and one database.
- The page writes no log of its requests. The gateway writes them.

## Known limits

- Each release, rollback or new start ends all sessions. While Keycloak is replaced, a login can fail, or a new session can end at once. Log in again.
- Two copies at `localhost`, such as development and production, share the cookies of the browser: a login in one ends the one
  in the other. Use two profiles of the browser.
- Only `http://localhost`, only on this machine.
- All agents share the limit of requests of one address.
