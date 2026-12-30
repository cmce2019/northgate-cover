# Production on AKS

> **Extra, not part of the assessment:** only to test how the code can scale and be delivered. The application needs only Docker: `./run.sh`.

`extras/deploy/aks/aks.sh create` runs production in two halves, both from the branch `deployed/prod`:

- **On your machine:** the page, its gateway and Argo CD, in the local cluster `northgate-aks-prod`.
- **In Azure:** the API and PostgreSQL. The page reaches the API through a tunnel. AKS has no public entry.

**AKS costs money until you delete it: [step 7](#7-delete-everything), also when you stop halfway.**

## What was seen

- **Production, 2026-12-29:** it started, both halves were healthy, and the page and the API answered. The next version arrived by itself in both halves. **Not seen:** a login, a quote or a policy, a rollback, and deleting it.
- **A trial, 2026-12-28, same script:** a quote, a policy, an endorsement, `403` without the role, a new version by itself, and a rollback that kept the data.
- **Not tried:** a rollback over a new migration, a cancellation, a renewal of the login, two people changing one policy, the sleep of the Mac, the end of the 24 hours.

## Before you start

- It starts empty. The data ends when AKS is deleted, and there is no backup: use only invented data.
- Only users with the role `agent` get data. The others get `403`.
- A new version or a rollback also changes production without Azure, if it exists. It has its own data.
- The subscription allows only one AKS in a region.
- If AKS does not work, the way back is `extras/deploy/environment.sh create prod`.

## Commands

| Command | What it does |
|---|---|
| `extras/deploy/aks/aks.sh create` | Creates the local cluster, delivers both halves and prints the address. Again: keeps the data and renews the access |
| `extras/deploy/aks/aks.sh delete` | Deletes **only the local cluster**. AKS stays and costs money |
| `extras/deploy/aks/aks.sh create --rehearsal` | The same without Azure and without cost |

The port is 28380, plus `HARNESS_SLOT`. You need the programs of [Run on Kubernetes](../README.md#what-is-needed) and 3,200 MiB of memory for Docker.

## The login

Write `.local/aks.env`, which Git ignores. The values are IDs, without quotes: the tenant, `northgate-web` and `northgate-api`.

```sh
LOGIN_TENANT=00000000-0000-0000-0000-000000000000
WEB_CLIENT_ID=00000000-0000-0000-0000-000000000000
API_CLIENT_ID=00000000-0000-0000-0000-000000000000
```

After a correction, run `create` again and restart the API:

```sh
kubectl --kubeconfig .local/aks.kubeconfig -n northgate-prod rollout restart deployment/api
```

## Step by step

From the root folder of the clone. Before step 4 nothing costs.

### 1. Entra ID

Register the applications and a test user: [What a person needs](../../infra/README.md#what-a-person-needs). Then [try the login](../../infra/page/README.md). A new user needs a phone with an authenticator app.

### 2. The version

A green run of `extras` has written this folder. To see: `deploy/aks/overlays/prod`. If not, make [a delivery](../README.md#a-delivery).

```sh
git fetch origin
git ls-tree --name-only origin/deployed/prod deploy/aks/overlays/
```

### 3. The rehearsal

Write `.local/aks.env` first: [The login](#the-login).

```sh
extras/deploy/aks/aks.sh create --rehearsal
```

Log in, quote, issue, endorse, cancel and log out. Then delete it:

```sh
extras/deploy/aks/aks.sh delete
```

### 4. Create AKS

**From here it costs 0.26 to 0.31 USD an hour.** The person who pays says yes first, each time. Then [create AKS](../../infra/aks/README.md#create) and do its [See](../../infra/aks/README.md#see), which writes `.local/aks.kubeconfig`.

### 5. Deliver

```sh
extras/deploy/aks/aks.sh create
```

It prints the address and when the access ends. If it says that the backend refuses the token, delete everything: [step 7](#7-delete-everything).

### 6. Look at it

- Log in as the test user, and quote, issue, endorse and cancel.
- Without a token the API answers `401`:

  ```sh
  curl --silent --output /dev/null --write-out '%{http_code}\n' http://localhost:28380/api/v1/policies
  ```

- No service is a `LoadBalancer` or a `NodePort`:

  ```sh
  kubectl --kubeconfig .local/aks.kubeconfig get services --all-namespaces
  ```

- Optional: a new version, and a [rollback](../README.md#roll-back).

Evidence that you commit has no IDs, email addresses or IP addresses.

### 7. Delete everything

```sh
extras/deploy/aks/aks.sh delete
```

Then [delete AKS](../../infra/aks/README.md#delete): both groups must say `false`. Then:

```sh
rm .local/aks.env .local/aks.kubeconfig
```

## Limits

- **The access ends after 24 hours at most.** What runs goes on until the tunnel breaks, and no new version arrives. Run `create` again, with a valid `az login`.
- **Without the tunnel** the page opens, and `/api/` answers `503` `SERVICE_UNAVAILABLE`. A change that is sent again is not saved twice.
- While the API is replaced, `/api/` can answer `503`: up to about 18 s was seen, and 48 s after the database pod was deleted.
- The page follows a rollback up to about 5 minutes late.
- Who has the token of the account `argocd` can reach the database. The tokens are only in a `Secret` of the local cluster.

## When something goes wrong

Run the same command again: it keeps the data.

| Problem | What to do |
|---|---|
| Your internet address changed | Correct `allowed_addresses` in [AKS](../../infra/aks/README.md#values) |
| `create` says that the cluster delivers to another backend | `delete`, then `create` |
| `create` ends after 15 minutes | Read what Argo CD says. If the version is wrong: [Roll back](../README.md#roll-back) |

To look:

```sh
kla() { kubectl --kubeconfig .local/kind-northgate-aks-prod.kubeconfig --context kind-northgate-aks-prod "$@"; }
kla -n argocd get applications
kla -n northgate logs deployment/tunnel
kubectl --kubeconfig .local/aks.kubeconfig -n northgate-prod get pods
kubectl --kubeconfig .local/aks.kubeconfig -n northgate-prod logs job/migrations
```

**Do not roll back to a version without `deploy/aks/overlays/prod`:** the next version then arrives without its migrations. If it happened, wait until both applications are `Synced`, and run this, tried only in a rehearsal:

```sh
kla -n argocd patch application backend page --type=merge -p '{"operation":{"sync":{"prune":true,"syncOptions":["PruneLast=true","ServerSideApply=true"]}}}'
```
