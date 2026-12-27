# Run on Kubernetes

- `deploy/cluster.sh create northgate` runs the whole application in a local `kind` cluster, and prints its address.
- `deploy/cluster.sh delete northgate` deletes the cluster and its images. The data ends with it.
- `deploy/environment.sh create prod` runs the version that the branch `deployed/prod` names, with Argo CD. To go back: "Roll
  back" below. For local use only: one node, one database, no HTTPS.

## What is needed

Docker (any engine), `kind` 0.33, `kubectl`, `helm`, `git`, `curl` and `perl`. At least 2,500 MiB of memory for Docker, besides
what else runs, and 3,200 MiB for an environment with Argo CD. Colima has 2 GiB when nobody says more. The first `create`
downloads images and charts.

## Commands

| Command | What it does |
|---|---|
| `deploy/cluster.sh create <name>` | Creates the cluster if there is none, builds the images, runs the migrations and starts everything. A second time it keeps the data, the passwords and the port |
| `deploy/cluster.sh delete <name>` | Deletes the cluster, our images of it and its files in `.local/`. It needs only Docker, `git` and `perl`. Without a cluster it only removes what is left |
| `deploy/cluster.sh agents <name>` | Prints the passwords of the two agents, one line each. It only reads. It needs only Docker, `kubectl` and `git` |

The port is 28080, plus `HARNESS_SLOT` if it is set. The access to the cluster is in `.local/kind-<name>.kubeconfig`, never in
`~/.kube/config`.

The files of one cluster in `.local/` are three:

| File | What it is |
|---|---|
| `kind-<name>.kubeconfig` | The access to the cluster |
| `kind-<name>.log` | The output of the last step that ran to its end. A failed step prints it |
| `kind-<name>.id` | Empty. It only tells the harness that there may be a cluster |

```sh
k() { kubectl --kubeconfig .local/kind-northgate.kubeconfig --context kind-northgate --namespace northgate "$@"; }
k get pods
k logs job/migrations
```

The demo agents `agent-a` and `agent-b` have passwords that the first `create` makes at random
([ADR-006](../prueba/especificacion/adr/006-secrets.md)). To see them, and then log in at the address that `create` printed:

```sh
deploy/cluster.sh agents northgate
```

## Environments

In an environment the cluster runs what Git says, not what is in your checkout. The branch `deployed/prod` has the folder
`deploy/` and the digests of three images, and Argo CD follows it ([ADR-007](../prueba/especificacion/adr/007-gitops.md)).

| Command | What it does |
|---|---|
| `deploy/environment.sh create prod` | Creates the cluster `northgate-prod` with the gateway and Argo CD, waits until the version works and prints its address. A second time it keeps the data, the passwords and the port |
| `deploy/environment.sh delete prod` | Deletes the cluster and its files in `.local/`. **The data ends with it** |
| `deploy/environment.sh agents prod` | Prints the passwords of the two agents, one line each. It only reads |

- The port is 28280, plus `HARNESS_SLOT` if it is set.
- Until there is a release, `create prod` says so and creates nothing.
- Argo CD reads the repository of `origin` over HTTPS, without a login, so the repository has to be public. With another kind of
  `origin`: `--repository <address>`.
- A new version in `deployed/prod` arrives by itself. A change of an object by hand is corrected by itself.
- After a change of `deploy/argocd/`, run `create` again. A version cannot change that folder.
- The clusters `northgate-dev` and `northgate-prod` belong to their environments: `cluster.sh` refuses both. The option
  `--cluster` is only for the tests: never use one name for two environments.

`deploy/environment.sh agents prod` shows the passwords of the two agents. The access to the cluster is as above, with
`northgate-prod` in place of `northgate`.

### The page of Argo CD

It is reached only through `kubectl`, from this machine. Keep the first command running and open `https://localhost:8443`, where
the certificate is one that Argo CD made itself. The user is `admin`, and the second command shows the password.

```sh
kubectl --kubeconfig .local/kind-northgate-prod.kubeconfig --context kind-northgate-prod -n argocd port-forward service/argocd-server 8443:443
kubectl --kubeconfig .local/kind-northgate-prod.kubeconfig --context kind-northgate-prod -n argocd get secret argocd-initial-admin-secret -o 'jsonpath={.data.password}' | base64 -d
```

## Roll back

Puts an earlier version into `deployed/prod`. Nothing is built, and the data stays: a migration is never undone, and each one
works with the version before. Go back one release. Further back nobody promises that it works.

**For `deployed/dev`,** so after a message of a run of `main` or of `create dev`, do not use the first block, which changes
production: use the one under "Development" at the end of this part.

First:

1. Cancel a run of `release` that is not finished, and wait until it has ended. Else it puts its version there. A cancelled run
   can have written its version just before it ended, so only then go on.
2. Do not repeat the run of the version that you take back.

Then, in any checkout. The second command shows one line for each version, the newest first. Put the first word of the line that
you want in place of `<commit>`, both times:

```bash
git fetch origin
git log --format='%h %ad %s' origin/deployed/prod
commit=$(git commit-tree '<commit>^{tree}' -p origin/deployed/prod -m 'Roll back to <commit>') && git push origin "${commit}:refs/heads/deployed/prod"
```

- Paste the last command exactly as it is. A push with nothing before the `:` deletes the branch, and the list of versions with
  it. With `&&`, nothing is pushed when the first part fails. zsh needs the braces of `${commit}`.
- If the push is refused, a version arrived meanwhile: run the first two commands again, look at the list, and repeat the last one.
- The cluster runs the earlier version within some minutes.
- **Do not revert `release`.** Git takes the commits of a reverted merge as already merged, so the next release would leave them
  out, without a message. The correction goes to `main`, and then to `release` with a normal pull request.
- `release` says what was approved, and `deployed/prod` what runs and since when. After a rollback they differ, on purpose.

**Development**

The same for `deployed/dev`. First cancel a run of `main` that is not finished, and wait until it has ended, and do not
repeat the run of the version that you take back. The correction goes to `main`, and the next merge brings its version.

```bash
git fetch origin
git log --format='%h %ad %s' origin/deployed/dev
commit=$(git commit-tree '<commit>^{tree}' -p origin/deployed/dev -m 'Roll back to <commit>') && git push origin "${commit}:refs/heads/deployed/dev"
```

- Paste the last command exactly as it is, and repeat after a refused push, as above.
- In both blocks, `<commit>` is from the list of the same branch. One of the other branch names images that do not exist:
  the running version goes on, and each later run fails. The way out is the same block again, with the line below the wrong one.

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
| Docker has less memory than the message asks for | Give it more. With Colima: `colima stop`, then `colima start --memory 4` |
| A workload does not become ready, with `cluster.sh` | The list of pods above the message often says why: `OOMKilled`, `Pending` or `ErrImagePull` |
| No network | `create` again when it is back |
| The job migrations failed, with `cluster.sh` | The API was not changed. The message has the command that shows the log. Correct the data, then `create` |
| The gateway did not accept an object | The message has the reason. A wrong snippet stops every later change of the gateway |
| Docker or the machine started again | It works by itself. If not, `create` |
| `.local/` is gone | `create` and `delete` work |
| Another checkout created the cluster | Run `delete` there. If that folder is gone: the next part |
| `DOCKER_HOST` names another Docker than before | The first cluster keeps its data, but the command does not see it there: use the Docker that created the cluster. `delete` on another one also removes the files of `.local/` |

Do not change the branch while `create` of `cluster.sh` works, which builds from your checkout. If it happened: `create` again.

Only an environment:

| What happened | What is there | What to do |
|---|---|---|
| `create` ended with an error of the version | The cluster, with what Argo CD says | The reason is outside of Git, such as the registry, the network or a full disk: correct it, and `create` again. It is in the version: "Roll back", or wait for the next one |
| A version failed later | The old version answers | The same |
| The version that was put back does not work either | The last one that worked goes on answering | An earlier one, with the same commands |
| `create` says that Argo CD is still trying | The old version, or none yet | `create` again: it goes on waiting |
| `create` says that there is no release yet, or no version yet | Nothing changed | Wait for the first release. With `dev`: wait until the run of `main` is green, also its job `deploy`. It needs no release |
| `create` says that Git did not answer | Nothing changed | Check the network, and that the repository is public. The question uses no login, proxy or certificate authority of this machine, neither from your configuration of Git nor from variables such as `HTTPS_PROXY`, because Argo CD has none of them. So `git ls-remote` by hand can work where it fails. An environment does not work behind a proxy that everything has to use, nor with a certificate authority of a company |
| `kind` itself was killed, or Docker or the machine stopped, while the node was made | A node that is not complete, without data | `create` fails again. **Only if no version ever ran there:** `delete`, then `create` |
| `create` fails again in the same way, and it is neither the version nor something outside | | **Only if nobody needs the data:** `delete`, then `create` |

### Why a version failed

`create` shows what Argo CD says, and so does the page of Argo CD. A version that fails does not replace the one that runs.

```sh
kp() { kubectl --kubeconfig .local/kind-northgate-prod.kubeconfig --context kind-northgate-prod "$@"; }
kp -n argocd get application northgate -o yaml
kp -n northgate get pods
kp -n northgate logs job/migrations
```

After Argo CD gave up with a version it corrects no change by hand either, until another version arrives or `create` runs again.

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
| `overlays/prod/` | The images by their digests, and the setting of the migrations for a rollback |
| `argocd/` | Argo CD: the values of its chart, its namespace and what it follows in each environment |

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
