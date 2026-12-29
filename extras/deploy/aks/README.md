# A release reaches the backend on AKS

- This folder delivers **production.** An Argo CD on your Mac delivers the version of `deployed/prod` in two halves: the page to a local cluster, and the API, its migrations and PostgreSQL to AKS. A green run of `release` writes that branch.
- **Production was not tried on AKS.** What ran there on 2026-12-28 was development, with the same script: the application started, a new version arrived by itself, and a rollback worked.
- It delivers by itself for at most 24 hours after each `create`, and only while the Mac is awake. **AKS costs money from its creation until you delete it:** step 9, also when you stop halfway.

```text
Mac                                                       Azure
browser -> localhost:28380                                AKS, namespace northgate-prod
  kind cluster northgate-aks-prod
    gateway -> web             the page
            -> Service api -> 2 pods tunnel == TLS ==> API of Kubernetes -> 2 pods api -> db
    Argo CD -> page      (this cluster)                                       ^ migrations
            -> backend   ================== TLS ===> API of Kubernetes
```

## What was tried, and what was not

| | |
|---|---|
| Production: its start, a release and a rollback | **Not tried** |
| AKS accepts the token of a service account from the Mac, with its own accounts off | Tried on 2026-12-28 with Kubernetes 1.37, without this application |
| Both halves in kind, the local cluster playing AKS too (`--rehearsal`) | Tried with development |
| On AKS: Argo CD with such a token, the tunnel over the internet, and the start of the application, with both halves healthy and an API that answered | Tried on 2026-12-28 with development |
| On AKS: a new version that arrives by itself, a quote, a policy and an endorsement, and `403` for a user without the role | Tried on 2026-12-28 with development |
| A rollback of development | Tried on 2026-12-28. Both halves were healthy again, and the policy and its endorsement stayed |
| A rollback over a new migration, a cancellation, a renewal of the login, the message that somebody else changed the policy, the sleep of the Mac and the end of the 24 hours | **Not tried** |

A person confirms these three points on AKS after step 7. So far only E34_AC9 was seen completely, with development. Write the date here.

| What | Date |
|---|---|
| E34_AC8: the work of a test user with the amounts of R04_AC7, `401` without a token, `403` without the role | |
| E34_AC9: a new version that arrives by itself, and a rollback | 2026-12-28, with development |
| E34_AC10: no public entry, and the page works again after the Mac slept | |

## Before production is on AKS

| Question | Answer |
|---|---|
| Which data does it have? | It starts empty, with new passwords |
| And the data of the local production? | The local production (`northgate-prod`) is another cluster with its own data and passwords. Nothing here deletes, moves or copies them, and `aks.sh` refuses that name |
| Two productions | If the local one runs, both follow `deployed/prod`, with different data. Say which one you show. To stop the local one and keep its data: `docker stop northgate-prod-control-plane` |
| A release and a rollback | A release changes both, and a rollback changes both: the local production and the one on AKS |
| How long does the data stay? | Its data ends when AKS is deleted. There is no backup, and AKS costs money each day, so it is not a place for data that must stay. Use only invented data |
| Who can log in? | Every user of the tenant can sign in at Microsoft. Only one with the role `agent` of `northgate-api` gets data. The others get `403`. A new user needs a phone for an authenticator app |
| Who else accepts these tokens? | The backend on Azure Container Apps (`extras/infra/container-apps`), if somebody runs it, accepts the same tokens. The local environments do not |
| Which way leads to the API? | Only the tunnel. No service has an entry from outside. The API of Kubernetes answers only `allowed_addresses`, and the token of the page can only read and open a connection |
| Somebody forgets AKS | 6 to 8 USD a day, about 190 to 225 a month. The budget only warns, up to two days late. A free trial ends with its credit, and Azure then disables the subscription |
| Production on AKS does not start | The local production is the way back: `extras/deploy/environment.sh create prod`. Development on AKS is not, because `main` no longer has it |
| One AKS or two? | The subscription allows 4 processors in a region, and one AKS uses all. So an AKS with development has to be deleted first |

## Commands

| Command | What it does |
|---|---|
| `extras/deploy/aks/aks.sh create` | Creates the cluster `northgate-aks-prod` if there is none, gives Argo CD and the page an access of 24 hours to AKS, waits until both halves work and prints the address. A second time it keeps the data and the passwords, and renews the access |
| `extras/deploy/aks/aks.sh delete` | Deletes **only the local cluster**. AKS stays and costs money |
| `extras/deploy/aks/aks.sh create --rehearsal` | The same with the local cluster in the place of AKS: no Azure, and no cost. Delete it before you use AKS |

The port is 28380, plus `HARNESS_SLOT` if it is set. `--cluster` and `--repository` exist only with `--rehearsal`, and are for tests.

You need what [extras/deploy/README.md](../README.md) names under "What is needed", with 3,200 MiB of memory for Docker, and for AKS also what [extras/infra/aks/README.md](../../infra/aks/README.md) names. With the local `dev`, the local `prod` or a check, one Docker can be too small. To stop `dev` and keep its data: `docker stop northgate-dev-control-plane`.

## The login

The script reads three lines of the new file `.local/aks.env`, which Git ignores. It never runs the file, and each value has to be an ID, without quotes:

```sh
LOGIN_TENANT=00000000-0000-0000-0000-000000000000
WEB_CLIENT_ID=00000000-0000-0000-0000-000000000000
API_CLIENT_ID=00000000-0000-0000-0000-000000000000
```

They are the IDs of [extras/infra/page/README.md](../../infra/page/README.md), "Settings". No new redirect address is needed: Microsoft ignores the port of `http://localhost`.

After you correct a setting, run `create` again. The page has it after about a minute. The API reads its values only when it starts. On AKS:

```sh
kubectl --kubeconfig .local/aks.kubeconfig -n northgate-prod rollout restart deployment/api
```

In a rehearsal:

```sh
kubectl --kubeconfig .local/kind-northgate-aks-prod.kubeconfig --context kind-northgate-aks-prod -n northgate-prod rollout restart deployment/api
```

## What a person does

Run every block at the root folder of the clone. It takes about 2 hours 40 of your attention, estimated. Before step 5 nothing costs.

### Before the first use

This folder delivered development before. First delete its local cluster `northgate-aks-dev`, in the folder that created it, and then AKS ("Delete" of [extras/infra/aks/README.md](../../infra/aks/README.md)). While it runs, it has the port 28380, and AKS goes on costing money. That folder deletes it with its own script. In that same folder, the script of this version deletes it too: `extras/deploy/aks/aks.sh delete --rehearsal --cluster northgate-aks-dev`. In any other folder it refuses. If the folder that created it is gone: ["The folder that created the cluster is gone"](../README.md#the-folder-that-created-the-cluster-is-gone).

### 1. Entra ID

Register the two applications and the test user as in "What a person needs" of [extras/infra/README.md](../../infra/README.md).

### 2. The first real login

Write `extras/infra/page/.env` as [extras/infra/page/README.md](../../infra/page/README.md) says, with `API_HOST=backend.invalid`. Then:

```sh
./run.sh stop
docker compose --file extras/infra/page/compose.yaml up --detach --wait --build
```

`up` says `unhealthy`, which is right here. Open `http://localhost:8080/` and log in. At the first login of a new user, Entra ID asks to register an authenticator app and offers no way to skip it. Have a phone ready: about 3 minutes for each user. To see: the login at Microsoft, back to the page, then `The service is not available. Try again in a moment.` Then:

```sh
docker compose --file extras/infra/page/compose.yaml down
```

### 3. The rehearsal

This folder reaches `deployed/prod` with a release, which is a merge of `main` into `release`: "A release" of [extras/deploy/README.md](../README.md). It needs its own yes. Wait for the green run of `release`, with its job `deploy (deployed/*)`. Write `.local/aks.env` as in "The login". Then:

```sh
extras/deploy/aks/aks.sh create --rehearsal
```

Open the address that it prints. Log in, quote, issue, endorse, cancel and `Log out`. All works.

### 4. A release arrives by itself

Make one more release, as in "A release" of [extras/deploy/README.md](../README.md). A release takes two runs of about 75 minutes each: the one of `main` and then the one of `release`. The two pods `api` then have the image `release-` with the commit of that release, and nobody typed a command:

```sh
kubectl --kubeconfig .local/kind-northgate-aks-prod.kubeconfig --context kind-northgate-aks-prod -n northgate-prod get pods -o 'custom-columns=POD:.metadata.name,IMAGE:.spec.containers[0].image'
```

### 5. Say yes to the cost, then create AKS

Before you say yes, look that the last release has this folder in `deployed/prod`:

```sh
git fetch origin
git ls-tree --name-only origin/deployed/prod deploy/aks/overlays/
```

To see: two lines, one of them `deploy/aks/overlays/prod`. Without that line, do the release of step 3 first. Else `create` of step 6 waits 15 minutes and ends with what Argo CD says.

**From here AKS costs 0.26 to 0.31 USD an hour, until step 9.** Each time that AKS is created, it needs a new yes of the person who pays for it. Delete the rehearsal first:

```sh
extras/deploy/aks/aks.sh delete
```

Then create AKS and do "See" of [extras/infra/aks/README.md](../../infra/aks/README.md), which writes `.local/aks.kubeconfig`. To see: one machine that is `Ready`.

### 6. Deliver to AKS

```sh
extras/deploy/aks/aks.sh create
```

To see: until when the access is valid, as date and time of your Mac, and the address. If it says that the backend refuses the token, go to step 9 and tell who planned this.

### 7. See it on AKS

- Log in at the address as the test user. Quote, issue, endorse, cancel and see the history. The cancellation gives the amounts of R04_AC7.
- Without a token the API answers `401`:

  ```sh
  curl --silent --output /dev/null --write-out '%{http_code}\n' http://localhost:28380/api/v1/policies
  ```

- With a user that has no role of the application, the page says that the access is refused (`403`).
- Make a release and wait for it, which takes two runs of about 75 minutes: the new version arrives by itself. Then do "Roll back" of [extras/deploy/README.md](../README.md), its first block, which is for `deployed/prod`. Both halves go back, and the policies stay. The local production goes back too. To roll back here you need two releases that were published with `deploy/aks/`. After the first one there is none to go back to.
- Nothing is public. No line has the type `LoadBalancer` or `NodePort`:

  ```sh
  kubectl --kubeconfig .local/aks.kubeconfig get services --all-namespaces
  ```

- Let the Mac sleep for some minutes. After it wakes, the page works again.

### 8. Keep the evidence

Save the commands, their output and screenshots in `extras/docs/aks/`, **without** IDs, email addresses or IP addresses. Look at each file before you commit it.

### 9. Delete everything

```sh
extras/deploy/aks/aks.sh delete
```

Then do "Delete" of [extras/infra/aks/README.md](../../infra/aks/README.md): both groups must say `false`. Then:

```sh
rm .local/aks.env .local/aks.kubeconfig
```

If nobody needs the page of step 2 any more, delete its image and its settings:

```sh
docker compose --file extras/infra/page/compose.yaml down --rmi local && rm extras/infra/page/.env
```

## The access

- `create` makes two accounts in `northgate-prod`: `argocd` may change the kinds of the backend and only read pods, volume claims and replica sets. `page` may only read, and open a connection to a pod. Neither gets a `Secret` from the API of Kubernetes.
- Each gets a token of at most 24 hours, which is only in a `Secret` of the local cluster. It is not in Git, in the output or in the arguments of a program. The address of AKS is not in Git.
- `create` prints when the access ends. After it: `create` again, with a valid login of `az`.

## While the tunnel is down

The page opens, and moving in it works. `/api/` answers `503` `SERVICE_UNAVAILABLE`, and the page says `The service is not available. Try again in a moment.` and `Service: unavailable`. A request that hangs ends after 10 s in the same way. A change that is sent again is not saved twice. The login at Microsoft goes on working. When an API pod is replaced, or the tunnel is open and answers nothing, `/api/` works again within 30 seconds after the backend is ready.

## Limits

| Limit | What to do |
|---|---|
| When the API is replaced, by a new version or a rollback, `/api/` can answer `503` for some seconds: up to about 18 s was seen with development. Expected in production too, also with 2 instances, because a tunnel stays with one pod until that pod ends | Try again. A change that is sent again is not saved twice |
| Seen with development: After the database pod was deleted, a new one was ready in 15 s with the data, and the health check of the API answered 503 for up to 48 s. Requests of agents were not measured | Wait |
| In the first minute after the API was replaced, many requests at the same moment can wait 10 s and then get `503`, and others can get `503` for about 10 s more | Try again |
| The access ends 24 hours after `create`, or earlier if AKS gives less. Then no new version reaches either half, and what runs goes on | `create` |
| The access has ended and the tunnel breaks, or its pod is replaced: `503` | `create` |
| Your own internet address changed: as when the access has ended | Correct `allowed_addresses` ([extras/infra/aks/README.md](../../infra/aks/README.md)) |
| After the Mac or Docker starts again, it works by itself inside the 24 hours | Else `create` |
| The page follows a rollback late, up to about 5 minutes: it first waits for the image that never came. The page before works with the new API | Wait |
| This folder is new: until the run of `release` that brings it has ended, `deployed/prod` has no `deploy/aks/overlays/prod`, and `create` ends after 15 minutes with what Argo CD says | Wait for the job deploy of that run, then `create` |
| A rollback to a version from before `deploy/aks/overlays/prod` existed takes the local production back, and changes nothing here: Argo CD reports an error, and what runs goes on | Do not roll back that far. If it happened, deliver a later release, and then do "After a version without this folder" below: that release arrives without its migrations |
| `deployed/prod` is shared with the local production: a release and a rollback change both | Say which one you show |
| The local cluster delivers to one backend. After a rehearsal, or for an AKS that was created again, `create` refuses and changes nothing, except that it starts a stopped cluster to ask it | `delete`, then `create` |
| While `create` or `delete` runs, `extras/deploy/environment.sh` and `extras/deploy/cluster.sh` in the same folder wait 30 s and are refused, and the other way round | Run it again after |
| The account of Argo CD, `argocd`, can create a pod, and a pod can use the `Secret` and the other account of its namespace. So who has its token has the database of `northgate-prod` | Use only invented data |
| The local `dev` and `prod` accept only tokens of their own Keycloak. The backend on Azure Container Apps (`extras/infra/container-apps`), if somebody runs it, accepts the same tokens as this one | |
| If a version failed for a reason outside Git, such as a registry that did not answer, `create` tries the backend once more. That this corrects it was not tried | `create` |
| One machine and one database, without backup. No machine checks each day that the two halves work in a cluster | Run the rehearsal before each use on AKS |

## When something goes wrong

The same command finishes the work after an error or a stop. In these commands, `get` only reads:

```sh
kla() { kubectl --kubeconfig .local/kind-northgate-aks-prod.kubeconfig --context kind-northgate-aks-prod "$@"; }
kla -n argocd get applications
kla -n northgate get pods
kla -n northgate logs deployment/tunnel
kla -n northgate logs job/backend-ready --all-containers
```

On AKS:

```sh
kubectl --kubeconfig .local/aks.kubeconfig -n northgate-prod get pods
kubectl --kubeconfig .local/aks.kubeconfig -n northgate-prod logs job/migrations
```

### After a version without this folder

While `deployed/prod` has no `deploy/aks/overlays/prod`, `get applications` shows `Unknown` for both after some minutes, and what runs goes on. The next release then arrives only in part: `SYNC STATUS` says `Synced` and the new API starts, but **its migrations do not run.** `create` does not correct that. Wait until `SYNC STATUS` says `Synced` for both, then run the complete delivery. It was tried in a rehearsal, not on AKS, and with a release that had no new migration:

```sh
kla() { kubectl --kubeconfig .local/kind-northgate-aks-prod.kubeconfig --context kind-northgate-aks-prod "$@"; }
kla -n argocd get applications
kla -n argocd patch application backend page --type=merge -p '{"operation":{"sync":{"prune":true,"syncOptions":["PruneLast=true","ServerSideApply=true"]}}}'
```

After about a minute:

```sh
kubectl --kubeconfig .local/aks.kubeconfig -n northgate-prod get job migrations -o 'custom-columns=IMAGE:.spec.template.spec.containers[0].image,DONE:.status.succeeded,AT:.status.completionTime'
kubectl --kubeconfig .local/aks.kubeconfig -n northgate-prod get deployment api -o 'custom-columns=IMAGE:.spec.template.spec.containers[0].image,READY:.status.readyReplicas'
```

To see: the same image twice, `DONE` 1 with a time of now, and `READY` 2.
