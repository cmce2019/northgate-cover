# A merge reaches the backend on AKS

- After a merge into `main`, an Argo CD on your Mac delivers the version of `deployed/dev` in two halves: the page to a local cluster, and the API, its migrations and PostgreSQL to AKS.
- **On 2026-12-28 the backend ran on AKS for the first time,** with the page in a local cluster: both halves were healthy, and the API answered. Not tried there: the work of a user, a new version, a rollback, the sleep of the Mac and the end of the 24 hours.
- It delivers by itself for at most 24 hours after each `create`, and only while the Mac is awake.
- **AKS costs money from its creation until you delete it:** step 9, also when you stop halfway.

```text
Mac                                                       Azure
browser -> localhost:28380                                AKS, namespace northgate-dev
  kind cluster northgate-aks-dev
    gateway -> web             the page
            -> Service api -> 2 pods tunnel == TLS ==> API of Kubernetes -> pod api -> db
    Argo CD -> page      (this cluster)                                       ^ migrations
            -> backend   ================== TLS ===> API of Kubernetes
```

## What was tried, and what was not

| | |
|---|---|
| AKS accepts the token of a service account from the Mac, with its own accounts off | Tried on 2026-12-28 with Kubernetes 1.37, without this application |
| Both halves in kind, the local cluster playing AKS too (`--rehearsal`) | Tried |
| Argo CD with such a token on AKS | Tried on 2026-12-28 |
| The tunnel over the internet | Tried on 2026-12-28 |
| The start of our application on AKS: both halves healthy, and the API answered | Tried on 2026-12-28 |
| The work of a user on AKS, a new version that arrives there, a rollback there, the sleep of the Mac and the end of the 24 hours | **Not tried** |

A person has confirmed none of the three points below on AKS yet. Write the date here after step 7.

| What | Date |
|---|---|
| E34_AC8: the work of a test user with the amounts of R04_AC7, `401` without a token, `403` without the role | |
| E34_AC9: a merge that arrives by itself, and a rollback | |
| E34_AC10: no public entry, and the page works again after the Mac slept | |

## Commands

| Command | What it does |
|---|---|
| `deploy/aks/aks.sh create` | Creates the cluster `northgate-aks-dev` if there is none, gives Argo CD and the page an access of 24 hours to AKS, waits until both halves work and prints the address. A second time it keeps the data and the passwords, and renews the access |
| `deploy/aks/aks.sh delete` | Deletes **only the local cluster**. AKS stays and costs money |
| `deploy/aks/aks.sh create --rehearsal` | The same with the local cluster in the place of AKS: no Azure, and no cost. Delete it before you use AKS |

The port is 28380, plus `HARNESS_SLOT` if it is set. `--cluster` and `--repository` exist only with `--rehearsal`, and are for tests.

You need what [deploy/README.md](../README.md) names under "What is needed", with 3,200 MiB of memory for Docker, and for AKS also what [infra/aks/README.md](../../infra/aks/README.md) names. With the local `dev`, `prod` or a check, one Docker can be too small. To stop `dev` and keep its data: `docker stop northgate-dev-control-plane`.

## The login

The script reads three lines of the new file `.local/aks.env`, which Git ignores. It never runs the file, and each value has to be an ID, without quotes:

```sh
LOGIN_TENANT=00000000-0000-0000-0000-000000000000
WEB_CLIENT_ID=00000000-0000-0000-0000-000000000000
API_CLIENT_ID=00000000-0000-0000-0000-000000000000
```

They are the IDs of [infra/page/README.md](../../infra/page/README.md), "Settings". No new redirect address is needed: Microsoft ignores the port of `http://localhost`.

After you correct a setting, run `create` again. The page has it after about a minute. The API reads its values only when it starts. On AKS:

```sh
kubectl --kubeconfig .local/aks.kubeconfig -n northgate-dev rollout restart deployment/api
```

In a rehearsal:

```sh
kubectl --kubeconfig .local/kind-northgate-aks-dev.kubeconfig --context kind-northgate-aks-dev -n northgate-dev rollout restart deployment/api
```

## What a person does

Run every block at the root folder of the clone. It takes about 2 hours 40 of your attention, estimated. Before step 5 nothing costs.

### 1. Entra ID

Register the two applications and the test user as in "What a person needs" of [infra/README.md](../../infra/README.md).

### 2. The first real login

Write `infra/page/.env` as [infra/page/README.md](../../infra/page/README.md) says, with `API_HOST=backend.invalid`. Then:

```sh
./run.sh stop
docker compose --file infra/page/compose.yaml up --detach --wait --build
```

`up` says `unhealthy`, which is right here. Open `http://localhost:8080/` and log in. At the first login of a new user, Entra ID asks to register an authenticator app and offers no way to skip it. Have a phone ready: about 3 minutes for each user. To see: the login at Microsoft, back to the page, then `The service is not available. Try again in a moment.` Then:

```sh
docker compose --file infra/page/compose.yaml down
```

### 3. The rehearsal

Wait for the green run of `main` with this folder, with its job `deploy (deployed/*)`. Write `.local/aks.env` as in "The login". Then:

```sh
deploy/aks/aks.sh create --rehearsal
```

Open the address that it prints. Log in, quote, issue, endorse, cancel and `Log out`. All works.

### 4. A merge arrives by itself

Merge anything into `main` and wait for its run, about 75 minutes. The pod `api` then has the image `main-` with the commit of that merge, and nobody typed a command:

```sh
kubectl --kubeconfig .local/kind-northgate-aks-dev.kubeconfig --context kind-northgate-aks-dev -n northgate-dev get pods -o 'custom-columns=POD:.metadata.name,IMAGE:.spec.containers[0].image'
```

### 5. Say yes to the cost, then create AKS

**From here AKS costs 0.26 to 0.31 USD an hour, until step 9.** Each time that AKS is created, it needs a new yes of the person who pays for it. Delete the rehearsal first:

```sh
deploy/aks/aks.sh delete
```

Then create AKS and do "See" of [infra/aks/README.md](../../infra/aks/README.md), which writes `.local/aks.kubeconfig`. To see: one machine that is `Ready`.

### 6. Deliver to AKS

```sh
deploy/aks/aks.sh create
```

To see: until when the access is valid, as date and time of your Mac, and the address. If it says that the backend refuses the token, go to step 9 and tell who planned this.

### 7. See it on AKS

- Log in at the address as the test user. Quote, issue, endorse, cancel and see the history. The cancellation gives the amounts of R04_AC7.
- Without a token the API answers `401`:

  ```sh
  curl --silent --output /dev/null --write-out '%{http_code}\n' http://localhost:28380/api/v1/policies
  ```

- With a user that has no role of the application, the page says that the access is refused (`403`).
- Merge into `main` and wait for the run: the new version arrives by itself. Then do "Roll back" of [deploy/README.md](../README.md) for `deployed/dev`, the block under "Development". Both halves go back, and the policies stay. To roll back here you need two versions that were published with `deploy/aks/`. After a first delivery there is only one.
- Nothing is public. No line has the type `LoadBalancer` or `NodePort`:

  ```sh
  kubectl --kubeconfig .local/aks.kubeconfig get services --all-namespaces
  ```

- Let the Mac sleep for some minutes. After it wakes, the page works again.

### 8. Keep the evidence

Save the commands, their output and screenshots in `docs/aks/`, **without** IDs, email addresses or IP addresses. Look at each file before you commit it.

### 9. Delete everything

```sh
deploy/aks/aks.sh delete
```

Then do "Delete" of [infra/aks/README.md](../../infra/aks/README.md): both groups must say `false`. Then:

```sh
rm .local/aks.env .local/aks.kubeconfig
```

If nobody needs the page of step 2 any more, delete its image and its settings:

```sh
docker compose --file infra/page/compose.yaml down --rmi local && rm infra/page/.env
```

## The access

- `create` makes two accounts in `northgate-dev`: `argocd` may change the kinds of the backend and only read pods, volume claims and replica sets. `page` may only read, and open a connection to a pod. Neither gets a `Secret` from the API of Kubernetes.
- Each gets a token of at most 24 hours, which is only in a `Secret` of the local cluster. It is not in Git, in the output or in the arguments of a program. The address of AKS is not in Git.
- `create` prints when the access ends. After it: `create` again, with a valid login of `az`.

## While the tunnel is down

The page opens, and moving in it works. `/api/` answers `503` `SERVICE_UNAVAILABLE`, and the page says `The service is not available. Try again in a moment.` and `Service: unavailable`. A request that hangs ends after 10 s in the same way. A change that is sent again is not saved twice. The login at Microsoft goes on working. When the API pod is replaced, or the tunnel is open and answers nothing, `/api/` works again within 30 seconds after the backend is ready.

## Limits

| Limit | What to do |
|---|---|
| In the first minute after the API was replaced, many requests at the same moment can wait 10 s and then get `503`, and others can get `503` for about 10 s more | Try again |
| The access ends 24 hours after `create`, or earlier if AKS gives less. Then no new version reaches either half, and what runs goes on | `create` |
| The access has ended and the tunnel breaks, or its pod is replaced: `503` | `create` |
| Your own internet address changed: as when the access has ended | Correct `allowed_addresses` ([infra/aks/README.md](../../infra/aks/README.md)) |
| After the Mac or Docker starts again, it works by itself inside the 24 hours | Else `create` |
| The page follows a rollback late, up to about 5 minutes: it first waits for the image that never came. The page before works with the new API | Wait |
| This folder was merged and the run of `main` has not ended: `deployed/dev` has no `deploy/aks/` yet, and `create` ends after 15 minutes with what Argo CD says | Wait for the job deploy of that run, then `create` |
| A rollback to a version from before `deploy/aks/` existed takes the local `dev` back, and changes nothing here | Deliver a later version |
| `deployed/dev` is shared: a rollback there also takes the local `dev` back | |
| The local cluster delivers to one backend. After a rehearsal, or for an AKS that was created again, `create` refuses and changes nothing, except that it starts a stopped cluster to ask it | `delete`, then `create` |
| While `create` or `delete` runs, `deploy/environment.sh` and `deploy/cluster.sh` in the same folder wait 30 s and are refused, and the other way round | Run it again after |
| The account of Argo CD, `argocd`, can create a pod, and a pod can use the `Secret` and the other account of its namespace. So who has its token has the database of `northgate-dev` | Use only invented data |
| The local `dev` and `prod` accept only tokens of their own Keycloak. The backend on Azure Container Apps (`infra/container-apps`), if somebody runs it, accepts the same tokens as this one | |
| The logout with the real Entra ID was not tried | |
| If a version failed for a reason outside Git, such as a registry that did not answer, `create` tries the backend once more. That this corrects it was not tried | `create` |
| One machine and one database, without backup. No machine checks each day that the two halves work in a cluster | Run the rehearsal before each use on AKS |
| Production on AKS does not exist | |

## When something goes wrong

The same command finishes the work after an error or a stop. In these commands, `get` only reads:

```sh
kla() { kubectl --kubeconfig .local/kind-northgate-aks-dev.kubeconfig --context kind-northgate-aks-dev "$@"; }
kla -n argocd get applications
kla -n northgate get pods
kla -n northgate logs deployment/tunnel
kla -n northgate logs job/backend-ready --all-containers
```

On AKS:

```sh
kubectl --kubeconfig .local/aks.kubeconfig -n northgate-dev get pods
kubectl --kubeconfig .local/aks.kubeconfig -n northgate-dev logs job/migrations
```
