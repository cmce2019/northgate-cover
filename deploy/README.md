# Run on Kubernetes

> **Extra, not part of the assessment:** only to test how the code can scale and be delivered. The application needs only Docker: `./run.sh`.

The application in a local `kind` cluster: one node, one database, no HTTPS.

- `extras/deploy/cluster.sh` runs the files of your checkout.
- `extras/deploy/environment.sh` runs production without Azure: the version that the branch `deployed/prod` names. Argo CD follows that branch ([ADR-007](../adr/007-gitops.md)).

**Production itself has its backend in Azure:** [aks/README.md](aks/README.md).

## What is needed

- Docker (any engine), `kind` 0.33, `kubectl`, `helm`, `git`, `curl` and `perl`.
- Memory for Docker: 2,500 MiB for `cluster.sh`, 3,200 MiB for production.
- 3 processors for Docker. With 2, a later version cannot start.
- For production, `origin` is a public repository.

Colima has 2 GiB and 2 processors when nobody says more.

## Commands

| Command | What it does |
|---|---|
| `extras/deploy/cluster.sh create northgate` | Builds the images, runs the migrations, starts everything and prints the address |
| `extras/deploy/environment.sh create prod` | The same with the version of `deployed/prod`. About 5 minutes, and with a slow network more than 20 |
| `extras/deploy/cluster.sh agents northgate`, `extras/deploy/environment.sh agents prod` | Prints the passwords of `agent-a` and `agent-b` |
| `extras/deploy/cluster.sh delete northgate`, `extras/deploy/environment.sh delete prod` | Deletes the cluster. **The data ends with it, and it does not ask** |

- A second `create` keeps the data, the passwords and the port.
- Ports: 28080 for `cluster.sh`, 28280 for production, plus `HARNESS_SLOT` if it is set.
- Passwords are random, one set for each cluster ([ADR-006](../adr/006-secrets.md)).
- Only the folder that created a cluster can use and delete it.
- To stop a cluster and keep its data: `docker stop northgate-prod-control-plane`, and later `docker start northgate-prod-control-plane`.
- After a change in `extras/deploy/argocd/`, run `create` again.
- `cluster.sh` builds changes without a commit, but does not replace the pods.

## A delivery

1. Try the version in the local copy, `./run.sh`, and run `./verify.sh`.
2. Push it to `extras`. **This is the approval.** Only the owner of the repository can push there.
3. Wait until the run is green, also its job `deploy (deployed/prod)`. Then look:

   ```bash
   git fetch origin
   git log -1 --format='%H' origin/extras
   git log -1 --format='%h %s' origin/deployed/prod
   git diff --stat origin/extras:extras/deploy origin/deployed/prod:deploy
   ```

   To see: `Deploy` with the commit of `extras`, and only `overlays/prod/images/kustomization.yaml` is different. If not: [If the job deploy fails](#if-the-job-deploy-fails).

4. Production gets it by itself. If there is none yet: [create it on AKS](aks/README.md#step-by-step), or without Azure with `extras/deploy/environment.sh create prod`.

**Rules on GitHub:** nobody can rewrite or delete `main` and `deployed/*`. CI and a rollback write in `deployed/prod`.

## Roll back

Puts an earlier version back in `deployed/prod`, which runs within some minutes. The data stays. A migration is never undone, so go back only one version.

1. Cancel a run of `extras` that is not finished, and wait until it has ended. Do not repeat the run of the version that you take back.
2. Run the first two commands. Take the **first, short** word of a line, never the long commit behind `Deploy`.
3. Put it in place of `<commit>`, both times:

```bash
git fetch origin
git log --format='%h %ad %s' origin/deployed/prod
commit=$(git commit-tree '<commit>^{tree}' -p origin/deployed/prod -m 'Roll back to <commit>') && git push origin "${commit}:refs/heads/deployed/prod"
```

- If the push is refused, start again with the first command.
- With the Git hooks on, a push can first run `./verify.sh`, which takes long.
- Then correct the fault in `extras`. The push of the correction delivers again.

## When something goes wrong

**Run the same command again.** `create` goes on and keeps the data. Only `delete` deletes.

| What happened | What to do |
|---|---|
| The version does not work | The old one goes on answering. [Roll back](#roll-back), or wait for the next one. [Why a version failed](#why-a-version-failed) |
| `There is no cluster`, but you created it. Or `delete` ended and it is still there | Another Docker answers: correct `DOCKER_HOST`. Do not run `create`. `docker ps --all --filter 'name=-control-plane'` shows the clusters |
| Another program uses the port | `lsof -nP -iTCP:<port> -sTCP:LISTEN` names it. Stop it, or set another `HARNESS_SLOT` before the first `create` |
| Too little memory, or `Insufficient cpu` | `colima stop`, then `colima start --cpus 3 --memory 8`, with your `--profile`. It stops everything in that Docker. The data stays |
| Git did not answer | Check the network, and that the repository is public. It does not work behind a proxy. If `origin` is a name of your SSH settings: `--repository <https address>` |
| The job migrations failed, with `cluster.sh` | The message has the command for the log. Correct the data, then `create` |
| A migration failed in production | The old version goes on answering. Correct it in a new commit of `extras` |
| `create` fails again in the same way | `delete`, then `create`. **This loses the data** |

### Why a version failed

For AKS: [its guide](aks/README.md#when-something-goes-wrong). Without Azure:

```sh
kp() { kubectl --kubeconfig .local/kind-northgate-prod.kubeconfig --context kind-northgate-prod "$@"; }
kp -n argocd get application northgate -o yaml
kp -n northgate get pods
kp -n northgate logs job/migrations
```

The page of Argo CD, at `https://localhost:8443` with the user `admin`. The first command shows the password:

```sh
kp -n argocd get secret argocd-initial-admin-secret -o 'jsonpath={.data.password}' | base64 -d
kp -n argocd port-forward service/argocd-server 8443:443
```

### If the job deploy fails

1. "Re-run failed jobs" of the last run, for 30 days. If `publish` failed: the same within one day, later "Re-run all jobs".
2. After a rollback do not repeat it, except to bring that version back.
3. If the message says "Roll back": take a version whose long commit is still in `extras` (`git branch --remotes --contains <commit>` shows `origin/extras`), then point 1.
4. Never rewrite the commits of `extras` that were delivered.

### The folder that created the cluster is gone

If nobody needs it. **This deletes all its data:**

```sh
kind delete cluster --name <name>
```

## Known limits

- Each release, rollback or new start ends all sessions.
- One gateway pod: when it starts again, nothing answers for about 15 s.
- Without the database, every address below `/api` gives `503`.
- All agents share the limit of requests of one address.
- For requests that no browser sends, the gateway answers `400`, `404`, `414` or `505` with HTML, and Compose mostly `400` `MALFORMED_REQUEST`.

An error, a limit or an address of the login is in two files: change both `extras/deploy/base/snippets.yaml` and `prueba/src/frontend/nginx/default.conf`.
